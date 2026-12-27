import { describe, expect, test } from "bun:test";
import { shareControl, type HueControl } from "../src/hue-control.ts";
import { messageOf } from "../src/lamp-restore.ts";
import { runUntil } from "./support/clock.ts";
import { draftOf, EMBERS, STROBE } from "./support/recipes.ts";
import { createControlRig, type ControlRig } from "./support/controls.ts";
import type { BridgeOptions } from "./support/spatial-bridge.ts";

/** Runs one request, with its clock, and says what came back and what the house is like then. */
async function outcome(kind: "direct" | "server", work: (control: HueControl, rig: ControlRig) => Promise<unknown>, options: BridgeOptions = {}) {
  const rig = createControlRig(kind, options);
  const answer = work(rig.control, rig).then((result) => ({ result }), (error: unknown) => ({ error: messageOf(error) }));
  await runUntil(rig.clock, answer);
  // A page would see what is running, because it asks this owner.
  return { ...(await answer), lamps: rig.lamps, effect: rig.owner.effects.status(), pattern: rig.owner.spatial.status() };
}

const wave = { shader: "wave", speed: 2, intensity: 0.5 } as const;
const warn = (rig: ControlRig, id: string) => void (rig.trouble[id] = "warns");

// The same promises, whether a request goes to the bridge from here or through the web server.
describe.each(["direct", "server"] as const)("the %s way", (kind) => {
  const lamp = { target: "The lamp-a", lamps: ["The lamp-a"], status: "done", warnings: [] };
  test.each<[string, (control: HueControl, rig: ControlRig) => Promise<unknown>, unknown]>([
    ["turns a room off", (c) => c.setRoom("kitchen", false, undefined), { room: "Kitchen", on: false, brightness: null, warnings: [] }],
    ["turns a room on with a brightness", (c) => c.setRoom("living", undefined, 30), { room: "Living room", on: true, brightness: 30, warnings: [] }],
    ["passes on a warning about a room", (c, rig) => (warn(rig, "group-room-kitchen"), c.setRoom("Kitchen", true, undefined)), { room: "Kitchen", on: true, brightness: null, warnings: ["group-room-kitchen may not have followed"] }],
    ["plays a scene", (c) => c.recallScene("relax", "living room"), { scene: "Relax", room: "Living room", warnings: [] }],
    ["starts an effect", (c) => c.startEffect("kitchen", "ember"), { room: "Kitchen", animation: "ember", status: "started" }],
    ["stops an effect", async (c) => (await c.startEffect("kitchen", "ember"), c.stopEffect()), { status: "stopped", warnings: [] }],
    ["has no effect to stop", (c) => c.stopEffect(), { status: "idle", warnings: [] }],
    ["does what a sentence says", (c) => c.run("turn the living room off"), { room: "Living room", on: false, brightness: null, warnings: [] }],
    ["starts an effect from a sentence", (c) => c.run("animate the kitchen with ember"), { room: "Kitchen", animation: "ember", status: "started" }],
    ["lists the spaces", (c) => c.spaces(), [{ id: "off", title: "All off", detail: "Turn every light off." }, { id: "evening", title: "Evening", detail: "Kitchen at 30 percent." }]],
    ["applies a space by its title", (c) => c.applySpace("evening"), { space: "Evening", warnings: [] }],
    ["applies a space by its id", (c) => c.applySpace("off"), { space: "All off", warnings: [] }],
    ["passes on a warning about a space", (c, rig) => (warn(rig, "group-room-kitchen"), c.applySpace("Evening")), { space: "Evening", warnings: ["group-room-kitchen may not have followed"] }],
    ["starts a pattern in a room by its name", (c) => c.startPattern({ stage: "living", ...wave }), { stageId: "room-living", stage: "Living room", kind: "room", mode: "writes", seed: 7, time: 0, lightIds: ["lamp-a", "lamp-b", "lamp-c"], ...wave }],
    ["starts a saved recipe by its name", async (c) => (await c.savePattern(EMBERS), c.startPattern({ stage: "living", ...wave, shader: "slow embers" })), { stageId: "room-living", ...wave, shader: EMBERS }],
    ["saves a recipe and lists it", async (c) => [await c.savePattern(EMBERS), await c.patterns()], [EMBERS, [{ ...EMBERS }]]],
    ["saves a new recipe under an id of its own", (c) => c.savePattern(draftOf(EMBERS)), { ...EMBERS, id: expect.any(String) }],
    ["deletes a recipe and says what it was", async (c) => (await c.savePattern(EMBERS), [await c.deletePattern(EMBERS.id), await c.patterns()]), [EMBERS, []]],
    ["stops a pattern", async (c) => (await c.startPattern({ stage: "room-living", ...wave }), c.stopPattern()), { status: "stopped", warnings: [] }],
    ["signals", (c) => c.signal({ target: "the lamp-a", color: "green", pulses: 1 }), lamp],
    ["signals in any color", (c) => c.signal({ target: "lamp-a", color: { x: 0.3, y: 0.3 }, style: "pulse" }), lamp],
  ])("%s", async (_name, work, result) => {
    expect(await outcome(kind, work)).toMatchObject({ result });
  });

  test.each<[string, (control: HueControl) => Promise<unknown>, string]>([
    ["a room", (c) => c.setRoom("garage", false, undefined), "no room matches garage"],
    ["a scene", (c) => c.recallScene("party", "kitchen"), "no scene matches party"],
    ["an effect", (c) => c.startEffect("garage", "ember"), "no room matches garage"],
    ["a space", (c) => c.applySpace("holiday"), "no space matches holiday"],
    ["a pattern", (c) => c.startPattern({ stage: "garage", ...wave }), "no room or entertainment area matches garage"],
    ["a signal", (c) => c.signal({ target: "garage" }), "no light or room matches garage"],
  ])("says that the name for %s is unknown, and changes nothing", async (_name, work, error) => {
    const { lamps } = createControlRig("direct");
    expect(await outcome(kind, work)).toEqual({ error, lamps, effect: null, pattern: null });
  });

  test.each<[string, (control: HueControl) => Promise<unknown>, string]>([
    ["shown", (c) => c.previewPattern(STROBE), "“Strobe” flashes"],
    ["saved", (c) => c.savePattern(STROBE), "“Strobe” flashes"],
    ["started", (c) => c.startPattern({ stage: "living", ...wave, shader: STROBE }), "“Strobe” flashes"],
  ])("a recipe that would flash is not %s", async (_name, work, error) => {
    expect(await outcome(kind, work)).toMatchObject({ error: expect.stringContaining(error), pattern: null });
  });

  test("refuses to set a room to nothing, and an effect there goes on", async () => {
    const seen = await outcome(kind, async (c, rig) => {
      await c.startEffect("Kitchen", "ember");
      const answer = await c.setRoom("Kitchen", undefined, undefined, 5_000).catch(messageOf);
      return [answer, rig.owner.effects.status()?.room];
    });
    expect(seen).toMatchObject({ result: ["name on or brightness for the room", "Kitchen"] });
  });

  test("deletes a recipe by its id only", async () => {
    expect(await outcome(kind, async (c) => (await c.savePattern(EMBERS), c.deletePattern("no/such")))).toMatchObject({ error: "no saved pattern has that id" });
  });

  test("shows the house with what is running in it, also when a sentence asks", async () => {
    const seen = await outcome(kind, async (c) => {
      await c.startEffect("kitchen", "ember");
      return [await c.house(), await c.run("list the rooms")];
    });
    // Made anew each time, because toMatchObject does not look at the same object twice.
    const house = () => ({ rooms: [{ name: "Living room" }, { name: "Kitchen" }, { name: "Both" }], activeAnimation: { room: "Kitchen", animation: "ember" }, activeSpatial: null });
    expect(seen).toMatchObject({ result: [house(), house()] });
  });
});

// Oracle: the other way. It covers what the table above does not spell out, such as what the lamps are like afterwards.
test.each<[string, (control: HueControl) => Promise<unknown>]>([
  ["a room", (c) => c.setRoom("Both", undefined, 45)],
  ["a space", (c) => c.applySpace("Evening")],
  ["an effect", (c) => c.startEffect("Living room", "aurora")],
  // A running one moves on with the clock, so the two would differ only by how long each request takes.
  ["a pattern that was stopped", async (c) => (await c.startPattern({ stage: "Both", ...wave }), c.stopPattern())],
  ["a signal", (c) => c.signal({ target: "Living room" })],
  ["a sentence", (c) => c.run("play relax in the living room")],
  ["a sentence it cannot read", (c) => c.run("sing")],
])("both ways leave the same house after %s", async (_name, work) => {
  expect(await outcome("server", work)).toEqual(await outcome("direct", work));
});

describe.each(["direct", "server"] as const)("a fade, the %s way", (kind) => {
  test.each<[string, (control: HueControl) => Promise<unknown>, Record<string, unknown>]>([
    ["a room", (c) => c.setRoom("Kitchen", undefined, 30, 600_000), { dynamics: { duration: 600_000 }, on: { on: true }, dimming: { brightness: 30 } }],
    ["a scene", (c) => c.recallScene("Relax", "Living room", 600_000), { recall: { action: "active", duration: 600_000 } }],
    ["a sentence", (c) => c.run("fade the living room to relax over 10 minutes"), { recall: { action: "active", duration: 600_000 } }],
  ])("of %s reaches the bridge", async (_name, work, body) => {
    const rig = createControlRig(kind);
    await runUntil(rig.clock, work(rig.control));
    expect(rig.writes.map((write) => write.body)).toEqual([body]);
  });
});

describe("a preview", () => {
  test("goes to the pages of the web server, and no lamp changes", async () => {
    const rig = createControlRig("server");
    expect(await rig.control.previewPattern(EMBERS)).toEqual({ recipe: EMBERS, pages: 2 });
    expect([rig.shown, rig.log]).toEqual([[EMBERS], []]);
  });

  test("says that there is no page when there is no web server", async () => {
    await expect(createControlRig("direct").control.previewPattern(EMBERS)).rejects.toThrow("the web server is not running");
  });
});

describe("sharing the lamps with a web server", () => {
  /** This process and a server, each with its own lamps, so that it shows who did what. */
  function pair() {
    const own = createControlRig("direct");
    const server = createControlRig("server");
    let up = false;
    const control = shareControl({ findServer: async () => (up ? server.control : null), direct: own.control, endOwn: own.owner.stopMotion });
    return { own, server, control, setUp: (next: boolean) => void (up = next) };
  }

  test("without one, this process does the work", async () => {
    const { own, server, control } = pair();
    await control.startEffect("Kitchen", "ember");
    expect([own.owner.effects.status()?.room, server.asked]).toEqual(["Kitchen", []]);
  });

  test("with one, the server does it, so its page can see and stop it", async () => {
    const { own, server, control, setUp } = pair();
    setUp(true);
    await control.startEffect("Kitchen", "ember");
    expect([own.log, server.owner.effects.status()?.room]).toEqual([[], "Kitchen"]);
    await control.stopEffect();
    expect(server.owner.effects.status()).toBeNull();
  });

  test.each<[string, (control: HueControl) => Promise<unknown>]>([
    ["a room", (c) => c.setRoom("Living room", false, undefined)],
    ["a scene", (c) => c.recallScene("Relax", "Living room")],
    ["an effect", (c) => c.startEffect("Living room", "ember")],
    ["a sentence", (c) => c.run("turn the living room off")],
    ["a space", (c) => c.applySpace("Evening")],
    ["a pattern", (c) => c.startPattern({ stage: "Living room", ...wave })],
    ["a signal", (c) => c.signal({ target: "lamp-a" })],
  ])("a server that comes up takes over with %s, and what ran here ends first", async (_name, work) => {
    const { own, server, control, setUp } = pair();
    const before = structuredClone(own.lamps);
    await control.startEffect("Kitchen", "ember");
    setUp(true);
    await runUntil(server.clock, work(control));
    expect([own.owner.effects.status(), own.lamps, server.asked.length > 0]).toEqual([null, before, true]);
  });

  test("a question ends nothing, and neither does work on recipes", async () => {
    const { own, control, setUp } = pair();
    await control.startEffect("Kitchen", "ember");
    setUp(true);
    await control.house();
    await control.spaces();
    await control.previewPattern(EMBERS);
    await control.savePattern(EMBERS);
    await control.patterns();
    await control.deletePattern(EMBERS.id);
    expect(own.owner.effects.status()?.room).toBe("Kitchen");
  });

  test("a stop reaches an effect that was started here before the server came up", async () => {
    const { own, control, setUp } = pair();
    await control.startEffect("Kitchen", "ember");
    setUp(true);
    expect(await control.stopEffect()).toEqual({ status: "stopped", warnings: [] });
    expect(own.owner.effects.status()).toBeNull();
  });

  // The server may have done the work before it failed, so doing it again here could undo what somebody did since.
  test("a request that fails at the server is not repeated here", async () => {
    const { own, server, control, setUp } = pair();
    setUp(true);
    server.failWrites(true);
    await expect(control.setRoom("Kitchen", true, undefined)).rejects.toThrow("bridge returned HTTP 503");
    expect(own.log).toEqual([]);
  });
});
