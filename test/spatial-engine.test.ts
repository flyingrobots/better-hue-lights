import { describe, expect, test } from "bun:test";
import type { SpatialSettings, SpatialStatus } from "../src/spatial-engine.ts";
import { evaluateRecipe, type Pattern } from "../src/spatial-recipes.ts";
import { evaluateShader, type Point, type SpatialShader } from "../src/spatial-shaders.ts";
import { createSpatialRig, LIVING_AREA, MIXED_AREA, type SpatialRig } from "./support/spatial-bridge.ts";
import { EMBERS, STROBE } from "./support/recipes.ts";

const settings = (stage: string, more: Partial<SpatialSettings> = {}): SpatialSettings => ({ stage, shader: "wave", speed: 1, intensity: 1, ...more });

/** The colors in the packet sent at a time, by channel. */
function sentAt(rig: SpatialRig, at: number): Record<number, number[]> {
  const packet = rig.packets.find((entry) => entry.at === at)?.packet;
  if (packet === undefined) throw new Error(`no packet at ${at}`);
  const channels: Record<number, number[]> = {};
  for (let from = 52; from < packet.length; from += 7) channels[packet[from]!] = [1, 3, 5].map((part) => packet.readUInt16BE(from + part));
  return channels;
}

function levels(shader: SpatialShader, point: Point, time: number, intensity = 1): number[] {
  const { r, g, b } = evaluateShader(shader, point, time, { intensity, seed: 7 });
  return [r, g, b].map((level) => Math.round(level * 0xffff));
}

const lampsOf = (rig: SpatialRig) => structuredClone(rig.lamps);

describe("spatial engine on an entertainment area", () => {
  test("streams each channel the color of its own place, 50 times a second", async () => {
    const rig = createSpatialRig();
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    await rig.clock.advance(1_000);
    expect(rig.packets).toHaveLength(51);
    for (const at of [0, 20, 640, 1_000]) {
      expect(sentAt(rig, at)).toEqual({ 0: levels("wave", { x: -0.9, y: 0.4 }, at / 1_000), 1: levels("wave", { x: 0.8, y: -0.6 }, at / 1_000) });
    }
    expect(rig.writes).toEqual([]);
  });

  test("speed and intensity reach the lamps", async () => {
    const rig = createSpatialRig();
    await rig.engine.start(rig.session, settings(MIXED_AREA, { shader: "plasma", speed: 2, intensity: 0.4 }));
    await rig.clock.advance(500);
    expect(sentAt(rig, 500)[1]).toEqual(levels("plasma", { x: 0.8, y: -0.6 }, 1, 0.4));
  });

  test("new settings carry on from the same moment in the same stream", async () => {
    const rig = createSpatialRig();
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    await rig.clock.advance(1_000);
    await rig.engine.start(rig.session, settings(MIXED_AREA, { speed: 2 }));
    await rig.clock.advance(100);
    expect(sentAt(rig, 1_100)[0]).toEqual(levels("wave", { x: -0.9, y: 0.4 }, 1.2));
    expect(rig.log.filter((line) => line.startsWith("start"))).toHaveLength(1);
  });

  test("a dot moved while it runs changes the next frame", async () => {
    const rig = createSpatialRig();
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    await rig.engine.place(rig.session, MIXED_AREA, { "lamp-d": { x: 0.25, y: 0 } });
    await rig.clock.advance(20);
    expect(sentAt(rig, 20)[0]).toEqual(levels("wave", { x: 0.25, y: 0 }, 0.02));
  });

  test("a stop ends the stream, then puts back every lamp, also the ones that were off", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    // What a stream leaves behind.
    Object.assign(rig.lamps["lamp-d"]!, { on: true, brightness: 3, xy: { x: 0.6, y: 0.3 } });
    Object.assign(rig.lamps["lamp-a"]!, { on: true, brightness: 100, xy: { x: 0.1, y: 0.7 } });
    expect(await rig.engine.stop()).toEqual({ status: "stopped", warnings: [] });
    expect(rig.lamps).toEqual(before);
    expect(rig.log.slice(-4)).toEqual(["link closed", "stop Music area", "write lamp-a", "write lamp-d"]);
    expect(rig.engine.status()).toBeNull();
    expect(await rig.engine.stop()).toEqual({ status: "idle", warnings: [] });
  });

  test("a stream the bridge will not stop is reported, and the lamps are still put back", async () => {
    const rig = createSpatialRig({ failStop: true });
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    rig.lamps["lamp-a"]!.brightness = 5;
    expect(await rig.engine.stop()).toEqual({ status: "stopped", warnings: ["bridge returned HTTP 503"] });
    expect(rig.lamps["lamp-a"]?.brightness).toBe(70);
  });

  // Another app has the lamps by then.
  test("a stream the bridge ends is over, and its lamps are left alone", async () => {
    const rig = createSpatialRig();
    const seen = follow(rig);
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    rig.drop("the bridge ended the stream");
    await rig.clock.advance(100);
    expect(rig.engine.status()).toBeNull();
    expect(seen).toEqual(["wave", null]);
    expect(rig.writes).toEqual([]);
  });

  // The bridge has the lamps in streaming mode before the link opens.
  test("a link that cannot open puts the lamps back", async () => {
    const rig = createSpatialRig({ failLink: true });
    const before = lampsOf(rig);
    await expect(rig.engine.start(rig.session, settings(MIXED_AREA))).rejects.toThrow("handshake timed out");
    expect(rig.engine.status()).toBeNull();
    expect(rig.log.slice(-3)).toEqual(["stop Music area", "write lamp-a", "write lamp-d"]);
    expect(rig.lamps).toEqual(before);
  });

  test("a room with an area of its own streams through it", async () => {
    const rig = createSpatialRig({ areas: [MIXED_AREA, LIVING_AREA] });
    expect(await rig.engine.start(rig.session, settings("room-living"))).toMatchObject({ stage: "Living room", mode: "stream" });
    expect(Object.keys(sentAt(rig, 0))).toEqual(["0", "2", "3", "4"]);
    expect(rig.log).toContain("start Living area");
  });
});

describe("spatial engine without an area", () => {
  test("writes to one lamp at a time, 100 ms apart, and streams nothing", async () => {
    const rig = createSpatialRig({ areas: [] });
    expect(await rig.engine.start(rig.session, settings("room-living"))).toMatchObject({ mode: "writes", lightIds: ["lamp-a", "lamp-b", "lamp-c"] });
    await rig.clock.advance(3_000);
    expect(rig.packets).toEqual([]);
    expect(rig.writes.length).toBeGreaterThan(20);
    expect(rig.writes.slice(1).every(({ at }, index) => at - rig.writes[index]!.at >= 100)).toBe(true);
    expect(new Set(rig.writes.map(({ id }) => id))).toEqual(new Set(["lamp-a", "lamp-b", "lamp-c"]));
  });

  test("a stop puts back power, brightness, and white or color", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    await rig.engine.start(rig.session, settings("room-living"));
    await rig.clock.advance(2_000);
    expect(rig.lamps).not.toEqual(before);
    await rig.engine.stop();
    expect(rig.lamps).toEqual(before);
    const written = rig.writes.length;
    await rig.clock.advance(1_000);
    expect(rig.writes).toHaveLength(written);
  });

  test("the restore waits for the write on its way", async () => {
    const rig = createSpatialRig({ writeMs: 60 });
    const before = lampsOf(rig);
    await rig.engine.start(rig.session, settings("room-kitchen"));
    await rig.clock.advance(20);
    const stop = rig.engine.stop();
    await rig.clock.advance(500);
    await stop;
    expect(rig.lamps).toEqual(before);
  });

  test("silent lamps are skipped, and a room of them is refused", async () => {
    const rig = createSpatialRig({ silent: ["lamp-b", "lamp-d"] });
    await expect(rig.engine.start(rig.session, settings("room-kitchen"))).rejects.toThrow("no lamp in Kitchen is answering");
    await rig.engine.start(rig.session, settings("room-living"));
    await rig.clock.advance(1_000);
    expect(rig.writes.some(({ id }) => id === "lamp-b")).toBe(false);
  });

  test("a bridge that stops answering ends it", async () => {
    const rig = createSpatialRig();
    const seen = follow(rig);
    await rig.engine.start(rig.session, settings("room-living"));
    rig.failWrites(true);
    await rig.clock.advance(5_000);
    expect(rig.engine.status()).toBeNull();
    expect(seen).toEqual(["wave", null]);
  });
});

describe("spatial engine and everything else", () => {
  test("ends an effect before it looks at the lamps", async () => {
    const rig = createSpatialRig();
    const house = await rig.session.snapshot();
    await rig.effects.start(rig.session, house, "Kitchen", "ember");
    await rig.clock.advance(100);
    rig.log.length = 0;
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    expect(rig.effects.status()).toBeNull();
    expect(rig.log).toEqual(["write lamp-d", "read lights", "start Music area"]);
  });

  test("another stage starts after the first one's lamps are back", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    await Promise.all([rig.engine.start(rig.session, settings("room-living")), rig.engine.start(rig.session, settings(MIXED_AREA))]);
    expect(rig.engine.status()?.stageId).toBe(MIXED_AREA);
    await rig.engine.stop();
    expect(rig.lamps).toEqual(before);
  });

  test("a stream another app runs is left alone", async () => {
    const rig = createSpatialRig({ busy: [MIXED_AREA] });
    await expect(rig.engine.start(rig.session, settings(MIXED_AREA))).rejects.toThrow("another app is streaming to Music area");
    await expect(rig.engine.start(rig.session, settings("room-living"))).rejects.toThrow("another app is streaming to Music area");
    expect(rig.log.filter((line) => line !== "read lights")).toEqual([]);
  });

  test("a stream another app runs elsewhere does not matter to a room", async () => {
    const rig = createSpatialRig({ areas: [LIVING_AREA], busy: [LIVING_AREA] });
    expect(await rig.engine.start(rig.session, settings("room-kitchen"))).toMatchObject({ mode: "writes" });
  });

  test("takes over from this server's own plain stream", async () => {
    const rig = createSpatialRig();
    await rig.entertainment.start(rig.session, MIXED_AREA);
    await rig.engine.start(rig.session, settings("room-living"));
    expect(rig.entertainment.status()).toBeNull();
    expect(rig.engine.status()?.mode).toBe("writes");
  });

  test("a write elsewhere leaves it running, and a write to its lamps ends it", async () => {
    const rig = createSpatialRig();
    await rig.engine.start(rig.session, settings("room-living"));
    await rig.engine.release(["lamp-d"]);
    expect(rig.engine.status()?.stageId).toBe("room-living");
    await rig.engine.release(["lamp-d", "lamp-b"]);
    expect(rig.engine.status()).toBeNull();
  });

  test("says what is running and where the pattern is", async () => {
    const rig = createSpatialRig();
    const seen: Array<SpatialStatus | null> = [];
    const unfollow = rig.engine.onChange(() => seen.push(rig.engine.status()));
    await rig.engine.start(rig.session, settings("zone-both", { shader: "storm", speed: 0.5, intensity: 0.6 }));
    await rig.clock.advance(3_000);
    expect(rig.engine.status()).toEqual({ stageId: "zone-both", stage: "Both", kind: "zone", shader: "storm", speed: 0.5, intensity: 0.6, mode: "writes", seed: 7, time: 1.5, lightIds: ["lamp-a", "lamp-b", "lamp-d"] });
    unfollow();
    await rig.engine.stop();
    expect(seen.map((status) => status?.time)).toEqual([0]);
  });

  test("an unknown stage is refused", async () => {
    const rig = createSpatialRig();
    await expect(rig.engine.start(rig.session, settings("attic"))).rejects.toThrow("no floorplan matches that id");
  });
});

describe("a recipe on the lamps", () => {
  const painted = (point: Point, time: number): number[] => {
    const { r, g, b } = evaluateRecipe(EMBERS, point, time, { intensity: 1, seed: 7 });
    return [r, g, b].map((level) => Math.round(level * 0xffff));
  };

  test.each<[string, SpatialSettings["shader"]]>([["its id", EMBERS.id], ["its name", "slow embers"], ["itself, unsaved", EMBERS]])("runs by %s", async (_name, shader) => {
    const rig = createSpatialRig({ recipes: typeof shader === "string" ? [EMBERS] : [] });
    expect(await rig.engine.start(rig.session, settings(MIXED_AREA, { shader }))).toMatchObject({ shader: EMBERS, seed: 7, time: 0 });
    await rig.clock.advance(2_000);
    expect(sentAt(rig, 2_000)).toEqual({ 0: painted({ x: -0.9, y: 0.4 }, 2), 1: painted({ x: 0.8, y: -0.6 }, 2) });
  });

  test("a new version carries on from the same moment, and a shader can take over", async () => {
    const rig = createSpatialRig();
    await rig.engine.start(rig.session, settings(MIXED_AREA, { shader: EMBERS }));
    await rig.clock.advance(1_000);
    const dim = { ...EMBERS, base: { ...EMBERS.base, level: 0.02 } };
    expect(await rig.engine.start(rig.session, settings(MIXED_AREA, { shader: dim }))).toMatchObject({ shader: dim, time: 1 });
    await rig.engine.start(rig.session, settings(MIXED_AREA, { shader: "plasma" }));
    await rig.clock.advance(20);
    expect(sentAt(rig, 1_020)[0]).toEqual(levels("plasma", { x: -0.9, y: 0.4 }, 1.02));
    expect(rig.log.filter((line) => line.startsWith("start"))).toHaveLength(1);
  });

  // A saved one can be a file that somebody edited by hand.
  test.each<[string, SpatialSettings["shader"], string]>([
    ["that would flash", STROBE, "“Strobe” flashes"],
    ["that would flash, from the file", "strobe", "“Strobe” flashes"],
    ["nobody saved", "sunset", "no pattern matches sunset"],
  ])("one %s is refused, and what runs goes on", async (_name, shader, message) => {
    const rig = createSpatialRig({ recipes: [EMBERS, STROBE] });
    await rig.engine.start(rig.session, settings(MIXED_AREA));
    await expect(rig.engine.start(rig.session, settings(MIXED_AREA, { shader }))).rejects.toThrow(message);
    await expect(rig.engine.start(rig.session, settings("room-kitchen", { shader }))).rejects.toThrow(message);
    expect(rig.engine.status()).toMatchObject({ shader: "wave", stageId: MIXED_AREA });
    expect(rig.writes).toEqual([]);
  });

  test("a damaged list of recipes does not keep a built-in shader from running", async () => {
    const rig = createSpatialRig();
    rig.patterns.list = () => Promise.reject(new Error("patterns.json is damaged"));
    expect(await rig.engine.start(rig.session, settings(MIXED_AREA))).toMatchObject({ shader: "wave" });
  });
});

describe("floorplan positions", () => {
  test("are stored dot by dot, and a reset forgets that room's alone", async () => {
    const rig = createSpatialRig();
    await rig.engine.place(rig.session, "room-kitchen", { "lamp-d": { x: 1, y: 1 } });
    const kitchen = { "room-kitchen": { "lamp-d": { x: 1, y: 1 } } };
    await rig.engine.place(rig.session, "room-living", { "lamp-a": { x: 0.5, y: -0.5 } });
    const stage = await rig.engine.place(rig.session, "room-living", { "lamp-b": { x: 0, y: 1 } });
    expect(stage).toMatchObject({ id: "room-living", moved: true });
    expect(rig.plan()).toEqual({ ...kitchen, "room-living": { "lamp-a": { x: 0.5, y: -0.5 }, "lamp-b": { x: 0, y: 1 } } });
    expect(await rig.engine.place(rig.session, "room-living", null)).toMatchObject({ moved: false });
    expect(rig.plan()).toEqual(kitchen);
  });

  test("for a dot that is not there are refused", async () => {
    const rig = createSpatialRig();
    await expect(rig.engine.place(rig.session, "room-living", { "lamp-d": { x: 0, y: 0 } })).rejects.toThrow("Living room has no lamp lamp-d");
    expect(rig.plan()).toBeNull();
  });
});

function follow(rig: SpatialRig): Array<Pattern | null> {
  const seen: Array<Pattern | null> = [];
  rig.engine.onChange(() => seen.push(rig.engine.status()?.shader ?? null));
  return seen;
}
