import { describe, expect, test } from "bun:test";
import type { House } from "../src/house.ts";
import { createSession, type HueSession } from "../src/hue-session.ts";
import type { LampPorts } from "../src/lamp-owner.ts";
import { sceneSignature } from "../src/scene-thumbs.ts";
import { createSpaces, type Space } from "../src/space-mode.ts";
import { createSpaceUndo } from "../src/space-undo.ts";
import { handleApi as handle, type WebApiDeps } from "../src/web-api.ts";
import { runUntil } from "./support/clock.ts";
import { idleLamps } from "./support/idle-lamps.ts";
import type { PatternRecipe } from "../src/spatial-recipes.ts";
import { createSpatialRig, MIXED_AREA, type BridgeOptions } from "./support/spatial-bridge.ts";
import { draftOf, EMBERS, memoryPatterns, STROBE } from "./support/recipes.ts";

const house: House = {
  homeGroupedLightId: "group-home",
  rooms: [{ id: "room-kitchen", kind: "room", name: "Kitchen", groupedLightId: "group-kitchen", lightIds: ["light-a"] }],
  lights: [
    {
      id: "light-a",
      name: "Counter",
      roomName: "Kitchen",
      on: true,
      brightness: 70,
      color: true,
      xy: { x: 0.4, y: 0.3 },
      mirek: 320,
      mirekMin: 153,
      mirekMax: 500,
      dimmable: true,
      capabilities: "color",
      gamut: null,
      gamutType: null,
      effects: [],
      activeEffect: null,
      reachable: true,
    },
  ],
  scenes: [{ id: "scene-1", name: "Energize", roomId: "room-kitchen", roomName: "Kitchen", colors: [], allocation: [], brightness: 100, mirek: 156, active: false, hasPalette: false, dynamic: false }],
};

/** A test that does not name the lamps gets some that nothing is moving, and one that does not name the undo gets an empty one. */
const handleApi = (request: Request, deps: Omit<WebApiDeps, "lamps" | "spaceUndo"> & Partial<Pick<WebApiDeps, "lamps" | "spaceUndo">>) =>
  handle(request, { lamps: idleLamps(), spaceUndo: createSpaceUndo(), ...deps });

function fakeSession(calls: Array<{ method: string; path: string; body?: string }>): HueSession {
  return {
    credentials: {
      bridgeHost: "bridge.example",
      bridgeId: "001788FFFE123456",
      applicationKey: "secret-application-key",
      clientKey: "secret-client-key",
    },
    request: async (call) => {
      calls.push(call);
      return JSON.stringify({ errors: [], data: [] });
    },
    snapshot: async () => house,
    refreshLights: async () => {
      calls.push({ method: "GET", path: "/clip/v2/resource/light" });
      return house;
    },
  };
}

describe("web API", () => {
  test("house snapshot omits bridge credentials", async () => {
    const response = await handleApi(new Request("http://hue.local/api/house"), {
      session: () => fakeSession([]),
    });
    expect(response?.status).toBe(200);
    const text = await response!.text();
    expect(text).not.toContain("secret-application-key");
    expect(text).not.toContain("secret-client-key");
    const body = JSON.parse(text) as House;
    expect(body.lights[0]?.name).toBe("Counter");
    expect(body.rooms[0]?.name).toBe("Kitchen");
    const fixture = house.scenes[0];
    if (fixture === undefined) throw new Error("fixture scene missing");
    expect(body.scenes[0]?.thumbUrl).toBe(`/api/scenes/scene-1/thumb?sig=${sceneSignature(fixture)}`);
  });

  test("serves a cached scene thumbnail for the current signature", async () => {
    const scene = house.scenes[0];
    if (scene === undefined) throw new Error("fixture scene missing");
    const sig = sceneSignature(scene);
    const path = "/tmp/better-hue-lights-test-thumb.webp";
    await Bun.write(path, Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]));
    const response = await handleApi(new Request(`http://hue.local/api/scenes/scene-1/thumb?sig=${sig}`), {
      session: () => fakeSession([]),
      ensureThumb: async () => path,
    });
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/webp");
    expect(response?.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  test("brightness write turns the light on and returns bridge warnings", async () => {
    const calls: Array<{ method: string; path: string; body?: string }> = [];
    const session = fakeSession(calls);
    session.request = async (call) => {
      calls.push(call);
      return JSON.stringify({
        errors: [{ description: "device (light-a) has communication issues, command (.brightness) may not have effect" }],
        data: [],
      });
    };
    const response = await handleApi(
      new Request("http://hue.local/api/lights/light-a", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brightness: 40 }),
      }),
      { session: () => session },
    );
    expect(response?.status).toBe(200);
    const body = (await response!.json()) as { warnings: string[] };
    expect(body.warnings[0]).toContain("communication issues");
    expect(calls[0]?.path).toBe("/clip/v2/resource/light/light-a");
    expect(calls[0]?.body).toContain('"brightness":40');
    expect(calls[0]?.body).toContain('"on":true');
  });

  test("restores an off light without turning it back on", async () => {
    const calls: Array<{ method: string; path: string; body?: string }> = [];
    const response = await handleApi(
      new Request("http://hue.local/api/rooms/room-kitchen/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lights: [{ id: "light-a", on: false, brightness: 40, xy: { x: 0.4, y: 0.3 }, mirek: 320, color: true }],
        }),
      }),
      { session: () => fakeSession(calls) },
    );
    expect(response?.status).toBe(200);
    expect(calls[0]?.path).toBe("/clip/v2/resource/light/light-a");
    expect(calls[0]?.body).toContain('"on":false');
    expect(calls[0]?.body).not.toContain("brightness");
    const body = (await response!.json()) as { warnings: string[]; house: House };
    expect(body.warnings).toEqual([]);
    expect(body.house.rooms[0]?.name).toBe("Kitchen");
  });

  test("light write does not refetch rooms or scenes", async () => {
    const bridge = cachedBridge();
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    const response = await handleApi(
      new Request("http://hue.local/api/lights/light-a", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on: false }),
      }),
      { session: () => bridge.session },
    );
    expect(response?.status).toBe(200);
    expect(bridge.calls).toEqual([
      "PUT /clip/v2/resource/light/light-a",
      "GET /clip/v2/resource/light",
    ]);
  });

  test("room write does not refetch rooms or scenes", async () => {
    const bridge = cachedBridge();
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    const response = await handleApi(
      new Request("http://hue.local/api/rooms/room-kitchen", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on: false }),
      }),
      { session: () => bridge.session },
    );
    expect(response?.status).toBe(200);
    expect(bridge.calls).toEqual([
      "PUT /clip/v2/resource/grouped_light/group-kitchen",
      "GET /clip/v2/resource/light",
    ]);
  });

  test("house read refreshes rooms, zones, lights, scenes, and Zigbee", async () => {
    const bridge = cachedBridge();
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    const response = await handleApi(new Request("http://hue.local/api/house"), {
      session: () => bridge.session,
    });
    expect(response?.status).toBe(200);
    expect(bridge.calls).toEqual([
      "GET /clip/v2/resource/room",
      "GET /clip/v2/resource/zone",
      "GET /clip/v2/resource/light",
      "GET /clip/v2/resource/scene",
      "GET /clip/v2/resource/zigbee_connectivity",
      "GET /clip/v2/resource/bridge_home",
    ]);
  });

  test.each([
    ["no body", undefined, "active", false],
    ["an empty object", {}, "active", false],
    ["dynamic false", { dynamic: false }, "active", false],
    ["dynamic true", { dynamic: true }, "dynamic_palette", true],
  ])("scene recall with %s", async (_name, body, action, dynamic) => {
    const bridge = cachedBridge();
    const response = await recall(bridge.session, body);
    expect(response?.status).toBe(200);
    expect(bridge.bodies).toEqual([JSON.stringify({ recall: { action } })]);
    const scene = ((await response!.json()) as { house: House }).house.scenes[0];
    expect([scene?.active, scene?.dynamic]).toEqual([true, dynamic]);
  });

  test.each<[string, string, string, unknown, unknown]>([
    ["a light", "PUT", "/api/lights/light-a", { brightness: 20, durationMs: 1_800_000 }, { dynamics: { duration: 1_800_000 }, on: { on: true }, dimming: { brightness: 20 } }],
    ["a room", "PUT", "/api/rooms/room-kitchen", { on: false, durationMs: 60_000 }, { dynamics: { duration: 60_000 }, on: { on: false } }],
    ["a scene", "POST", "/api/scenes/scene-1/recall", { durationMs: 1_800_000 }, { recall: { action: "active", duration: 1_800_000 } }],
    ["a moving scene", "POST", "/api/scenes/scene-1/recall", { dynamic: true, durationMs: 5_000 }, { recall: { action: "dynamic_palette", duration: 5_000 } }],
    ["a room that goes back", "POST", "/api/rooms/room-kitchen/restore", { lights: [{ id: "light-a", on: false, brightness: null, mirek: null, xy: null, color: false }], durationMs: 0 }, { dynamics: { duration: 0 }, on: { on: false } }],
    ["a typed command", "POST", "/api/command", { text: "fade the kitchen to Energize over 30 minutes" }, { recall: { action: "active", duration: 1_800_000 } }],
    ["a typed brightness", "POST", "/api/command", { text: "dim the kitchen to 20 over 15m" }, { dynamics: { duration: 900_000 }, on: { on: true }, dimming: { brightness: 20 } }],
  ])("a fade of %s goes to the bridge, which does it by itself", async (_name, method, path, body, sent) => {
    const bridge = cachedBridge();
    const response = await handleApi(new Request(`http://hue.local${path}`, { method, body: JSON.stringify(body) }), { session: () => bridge.session, lamps: idleLamps() });
    expect(response?.status).toBe(200);
    expect(bridge.bodies.map((text): unknown => JSON.parse(text))).toEqual([sent]);
  });

  test.each([
    ["a light", "PUT", "/api/lights/light-a", { on: true, durationMs: 6_000_001 }],
    ["a room", "PUT", "/api/rooms/room-kitchen", { on: true, durationMs: 6_000_001 }],
    ["a scene", "POST", "/api/scenes/scene-1/recall", { durationMs: 6_000_001 }],
    ["a typed command", "POST", "/api/command", { text: "turn the kitchen off over 3 hours" }],
  ])("a fade of %s that is longer than the bridge can do is refused, and nothing is sent", async (_name, method, path, body) => {
    const bridge = cachedBridge();
    const response = await handleApi(new Request(`http://hue.local${path}`, { method, body: JSON.stringify(body) }), { session: () => bridge.session, lamps: idleLamps() });
    expect([response?.status, await response?.text()]).toEqual([400, expect.stringContaining("a fade can last at most 100 minutes")]);
    expect(bridge.bodies).toEqual([]);
  });

  test("a plain recall ends the dynamic state", async () => {
    const bridge = cachedBridge();
    await recall(bridge.session, { dynamic: true });
    await recall(bridge.session, undefined);
    expect((await bridge.session.snapshot()).scenes[0]).toMatchObject({ active: true, dynamic: false });
  });

  test("scene recall refuses a dynamic value that is not a boolean", async () => {
    const bridge = cachedBridge();
    expect((await recall(bridge.session, { dynamic: "yes" }))?.status).toBe(400);
    expect(bridge.bodies).toEqual([]);
  });

  test("playing a scene dynamically first ends the effect running in its room", async () => {
    const bridge = cachedBridge();
    const lamps = idleLamps();
    await lamps.startEffect(bridge.session, "Kitchen", "breathe");
    await recall(bridge.session, { dynamic: true }, lamps);
    const puts = bridge.calls.filter((call) => call.startsWith("PUT"));
    expect(puts.length).toBeGreaterThan(1);
    expect(puts.at(-1)).toBe("PUT /clip/v2/resource/scene/scene-1");
    expect(lamps.effects.status()).toBeNull();
  });

  test("the house and both effect routes name the running effect", async () => {
    const deps = { session: () => fakeSession([]), lamps: idleLamps() };
    const send = async (path: string, body?: unknown) => {
      const init = body === undefined ? {} : { method: "POST", body: JSON.stringify(body) };
      const response = await handleApi(new Request(`http://hue.local${path}`, init), deps);
      return ((await response!.json()) as { activeAnimation: unknown }).activeAnimation;
    };
    const running = { roomId: "room-kitchen", room: "Kitchen", animation: "ember" };
    expect(await send("/api/house")).toBeNull();
    expect(await send("/api/animations", { room: "room-kitchen", animation: "ember" })).toEqual(running);
    expect(await send("/api/house")).toEqual(running);
    expect(await send("/api/animations/stop", {})).toBeNull();
    expect(await send("/api/house")).toBeNull();
  });

  test("serves the live feed as an unbuffered event stream", async () => {
    const body = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(new TextEncoder().encode(": hi\n\n")) });
    const response = await handleApi(new Request("http://hue.local/api/events"), { session: () => fakeSession([]), events: () => body });
    expect(response?.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response?.headers.get("cache-control")).toBe("no-cache, no-transform");
    const chunk = await response!.body!.getReader().read();
    expect(new TextDecoder().decode(chunk.value)).toBe(": hi\n\n");
  });

  test("rejects a light write with no fields", async () => {
    const response = await handleApi(
      new Request("http://hue.local/api/lights/light-a", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
      { session: () => fakeSession([]) },
    );
    expect(response?.status).toBe(400);
  });
});

describe("spaces API", () => {
  test("lists the presets when nothing is stored", async () => {
    const api = spacesApi();
    expect((await api.list()).map((space) => space.title)).toEqual(["Awake", "All off"]);
  });

  test("saves the current house as a space", async () => {
    const api = spacesApi();
    const response = await api.call("POST", "/api/spaces", { title: "  Dinner ", current: true });
    expect(response.status).toBe(200);
    const { space, spaces } = (await response.json()) as { space: Space; spaces: Space[] };
    expect(space).toMatchObject({ title: "Dinner", detail: "Every room at 70 percent.", actions: [{ roomId: "room-kitchen", on: true, brightness: 70, mirek: 320 }] });
    expect(spaces.at(-1)).toEqual(space);
    expect(api.calls).toEqual([]);
  });

  test("updates, applies, and deletes a space", async () => {
    const api = spacesApi();
    const created = await api.call("POST", "/api/spaces", { title: "Dinner", detail: "Mine", actions: [{ roomId: "room-kitchen", on: true, brightness: 30 }] });
    const { space } = (await created.json()) as { space: Space };
    expect(space.detail).toBe("Mine");
    await api.call("POST", "/api/spaces", { id: space.id, title: "Late", actions: [{ roomId: "room-kitchen", on: true, brightness: 10 }] });
    expect((await api.call("POST", `/api/spaces/${space.id}`)).status).toBe(200);
    const [write] = api.calls.filter(({ method }) => method === "PUT");
    expect(write?.path).toBe("/clip/v2/resource/grouped_light/group-home");
    expect(write?.body).toContain('"brightness":10');
    expect((await api.call("DELETE", `/api/spaces/${space.id}`)).status).toBe(200);
    expect((await api.list()).map((entry) => entry.title)).toEqual(["Awake", "All off"]);
  });

  test.each([
    ["no title", { title: " ", current: true }],
    ["neither actions nor the current state", { title: "X" }],
    ["both actions and the current state", { title: "X", current: true, actions: [{ home: true, on: false }] }],
    ["no actions", { title: "X", actions: [] }],
    ["white and color together", { title: "X", actions: [{ home: true, on: true, mirek: 300, xy: { x: 0.3, y: 0.3 } }] }],
    ["an unknown room", { title: "X", actions: [{ roomId: "gone", on: true }] }],
  ])("refuses a space with %s", async (_name, body) => {
    const api = spacesApi();
    expect((await api.call("POST", "/api/spaces", body)).status).toBe(400);
    expect(await api.list()).toHaveLength(2);
  });

  test("applying a space that is gone is an error and writes nothing", async () => {
    const api = spacesApi();
    expect((await api.call("POST", "/api/spaces/gone")).status).toBe(400);
    expect(api.calls).toEqual([]);
  });
});

describe("undoing a space", () => {
  const AS_IT_WAS = ["lamp-a on 70% xy 0.5,0.4", "lamp-b on 40% mirek 370", "lamp-c off 25%", "plug-p on", "lamp-d off 90% xy 0.2,0.1"];
  const lampsOf = (api: ReturnType<typeof spatialApi>): string[] =>
    Object.entries(api.rig.lamps).map(([id, { on, brightness, xy, mirek }]) =>
      [id, on ? "on" : "off", brightness === undefined ? "" : `${brightness}%`, mirek !== undefined ? `mirek ${mirek}` : xy === undefined ? "" : `xy ${xy.x},${xy.y}`].filter((part) => part !== "").join(" "),
    );
  const offered = async (api: ReturnType<typeof spatialApi>): Promise<unknown> => (await api.read("GET", "/api/spaces")).canUndoSpace;

  // Oracle: the lamps in the stand-in bridge, written down before anything was applied.
  test.each(["off", "awake"])("puts the whole house back after %s: power, brightness, color and white", async (space) => {
    const api = spatialApi();
    const before = (await api.read("GET", "/api/house")).lights;
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
    await api.read("POST", `/api/spaces/${space}`);
    expect(lampsOf(api)).not.toEqual(AS_IT_WAS);
    const undone = await api.read("POST", "/api/spaces/undo");
    expect(undone).toMatchObject({ ok: true, warnings: [] });
    expect(undone.house.lights).toEqual(before);
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
  });

  test("is offered by name after a space, once, and with nothing to undo it is refused and writes nothing", async () => {
    const api = spatialApi();
    expect(await offered(api)).toBeNull();
    await api.read("POST", "/api/spaces/off");
    expect(await offered(api)).toEqual({ title: "All off" });
    await api.read("POST", "/api/spaces/undo");
    expect(await offered(api)).toBeNull();
    const writes = api.rig.writes.length;
    const again = await api.call("POST", "/api/spaces/undo");
    expect([again.status, await again.json()]).toEqual([400, { error: "nothing to undo" }]);
    expect(api.rig.writes).toHaveLength(writes);
  });

  test("remembers what the bridge says now, and not an older reading", async () => {
    const api = spatialApi();
    await api.read("GET", "/api/house");
    api.rig.lamps["lamp-a"] = { on: true, brightness: 12, mirek: 200, xy: { x: 0.45, y: 0.41 } };
    await api.read("POST", "/api/spaces/off");
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)[0]).toBe("lamp-a on 12% mirek 200");
  });

  test.each([
    ["an effect", "/api/animations", { room: "Living room", animation: "ember" }],
    ["a light pattern", "/api/spatial/start", { stage: "room-living", shader: "plasma" }],
  ])("a space that ends %s remembers the lamps from before it", async (_name, path, body) => {
    const api = spatialApi();
    await api.read("POST", path, body);
    await api.rig.clock.advance(3_000);
    expect(lampsOf(api)).not.toEqual(AS_IT_WAS);
    await api.read("POST", "/api/spaces/off");
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
  });

  test.each([
    ["an effect", "/api/animations", { room: "Living room", animation: "ember" }],
    ["a light pattern", "/api/spatial/start", { stage: "room-living", shader: "plasma" }],
  ])("ends %s that was started since", async (_name, path, body) => {
    const api = spatialApi();
    await api.read("POST", "/api/spaces/awake");
    await api.read("POST", path, body);
    await api.rig.clock.advance(3_000);
    expect((await api.read("POST", "/api/spaces/undo")).house).toMatchObject({ activeAnimation: null, activeSpatial: null });
    await api.rig.clock.advance(3_000);
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
  });

  test("with nothing to undo leaves an effect running", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/animations", { room: "Living room", animation: "ember" });
    await api.call("POST", "/api/spaces/undo");
    expect(api.rig.effects.status()).not.toBeNull();
  });

  test("a second tap on the same space keeps the house from before the first, whatever a silent lamp says", async () => {
    const api = spatialApi({ silent: ["lamp-d"] });
    await api.read("POST", "/api/spaces/off");
    api.rig.lamps["lamp-d"]!.on = true;
    await api.read("POST", "/api/spaces/off");
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
  });

  test("the same space after a change to the house remembers that change", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spaces/off");
    await api.read("PUT", "/api/lights/lamp-d", { on: true, brightness: 15 });
    await api.read("POST", "/api/spaces/off");
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(["lamp-a off 70% xy 0.5,0.4", "lamp-b off 40% mirek 370", "lamp-c off 25%", "plug-p off", "lamp-d on 15% xy 0.2,0.1"]);
  });

  test("another space is the one that is undone, even when it changes nothing", async () => {
    const allOff = { detail: "", actions: [{ home: true, on: false }] };
    const api = spatialApi({}, [{ id: "off", title: "All off", ...allOff }, { id: "away", title: "Away", ...allOff }]);
    await api.read("POST", "/api/spaces/off");
    const dark = lampsOf(api);
    await api.read("POST", "/api/spaces/away");
    expect(await offered(api)).toEqual({ title: "Away" });
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(dark);
  });

  test("goes back one space, and not two", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spaces/awake");
    const awake = lampsOf(api);
    await api.read("POST", "/api/spaces/off");
    expect(await offered(api)).toEqual({ title: "All off" });
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(awake);
    expect((await api.call("POST", "/api/spaces/undo")).status).toBe(400);
  });

  test("a space that is refused leaves the last undo alone", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spaces/off");
    expect((await api.call("POST", "/api/spaces/gone")).status).toBe(400);
    expect(await offered(api)).toEqual({ title: "All off" });
  });

  test("a space whose rooms are all gone leaves the last undo alone", async () => {
    const api = spatialApi({}, [{ id: "off", title: "All off", detail: "", actions: [{ home: true, on: false }] }, { id: "attic", title: "Attic", detail: "", actions: [{ roomId: "room-gone", on: true }] }]);
    await api.read("POST", "/api/spaces/off");
    expect((await api.call("POST", "/api/spaces/attic")).status).toBe(400);
    expect(await offered(api)).toEqual({ title: "All off" });
  });

  test("one lamp that refuses is reported, and the others still go back", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spaces/off");
    api.rig.trouble["lamp-b"] = "refuses";
    expect((await api.read("POST", "/api/spaces/undo")).warnings).toEqual(["bridge returned HTTP 503"]);
    expect(lampsOf(api)).toEqual(AS_IT_WAS.map((lamp) => (lamp.startsWith("lamp-b") ? "lamp-b off 40% mirek 370" : lamp)));
  });

  test("stays on offer when the bridge does not answer, so it can be tried again", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spaces/off");
    api.rig.failWrites(true);
    api.rig.failReads(true);
    expect((await api.call("POST", "/api/spaces/undo")).status).toBe(400);
    api.rig.failWrites(false);
    api.rig.failReads(false);
    expect(await offered(api)).toEqual({ title: "All off" });
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
  });

  test.each(["left there", "tried again"])("a space the bridge takes only in part, and that is then %s, can be undone", async (tries) => {
    const api = spatialApi({}, [{ id: "split", title: "Split", detail: "", actions: [{ roomId: "room-living", on: false }, { roomId: "room-kitchen", on: true, brightness: 30 }] }]);
    api.rig.trouble["group-room-kitchen"] = "refuses";
    expect((await api.call("POST", "/api/spaces/split")).status).toBe(400);
    delete api.rig.trouble["group-room-kitchen"];
    if (tries === "tried again") await api.read("POST", "/api/spaces/split");
    await api.read("POST", "/api/spaces/undo");
    expect(lampsOf(api)).toEqual(AS_IT_WAS);
  });
});

describe("entertainment API", () => {
  const red = { channelId: 1, r: 65535, g: 0, b: 0 };

  test("lists the areas with their channels and no stream", async () => {
    const api = entertainmentApi();
    const response = await api.call("GET", "/api/entertainment");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      areas: [
        { id: AREA, name: "Music area", type: "music", active: false, channels: [{ id: 0, position: { x: -1, y: 0, z: 0.5 }, serviceIds: [] }, { id: 1, position: { x: 1, y: 0, z: 0.5 }, serviceIds: [] }], lightIds: ["light-a"] },
      ],
      stream: null,
    });
  });

  test("starts a stream, reports it, and stops it", async () => {
    const api = entertainmentApi();
    const stream = { areaId: AREA, area: "Music area", lightIds: ["light-a"], framesSent: 1, runningMs: 0 };
    const started = await api.call("POST", "/api/entertainment/start", { area: "music", channels: [red] });
    expect(started.status).toBe(200);
    expect(await started.json()).toEqual({ ok: true, stream });
    expect(api.packets.map((packet) => packet.subarray(52).toString("hex"))).toEqual(["00000000000000" + "01ffff00000000"]);
    expect(await (await api.call("GET", "/api/entertainment")).json()).toMatchObject({ stream });
    expect(await (await api.call("POST", "/api/entertainment/stop")).json()).toEqual({ ok: true, status: "stopped", warnings: [], stream: null });
    expect(await (await api.call("POST", "/api/entertainment/stop")).json()).toEqual({ ok: true, status: "idle", warnings: [], stream: null });
    expect(api.writes).toEqual(['{"action":"start"}', '{"action":"stop"}']);
  });

  test("keeps the keys out of a failed start", async () => {
    const api = entertainmentApi({ openLink: async () => Promise.reject(new Error("The DTLS handshake timed out")) });
    const response = await api.call("POST", "/api/entertainment/start", { area: AREA });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "The DTLS handshake timed out" });
  });

  test.each([
    ["no area", {}],
    ["an unknown area", { area: "attic" }],
    ["a channel the area lacks", { area: AREA, channels: [{ ...red, channelId: 7 }] }],
    ["a level above 16 bits", { area: AREA, channels: [{ ...red, g: 65536 }] }],
    ["a missing level", { area: AREA, channels: [{ channelId: 1, r: 1, g: 1 }] }],
    ["more than 20 channels", { area: AREA, channels: Array.from({ length: 21 }, () => red) }],
  ])("refuses a start with %s and leaves the bridge alone", async (_name, body) => {
    const api = entertainmentApi();
    expect((await api.call("POST", "/api/entertainment/start", body)).status).toBe(400);
    expect(api.writes).toEqual([]);
    expect(api.packets).toEqual([]);
  });
});

describe("pattern recipes API", () => {
  const names = (patterns: PatternRecipe[]): string[] => patterns.map(({ name }) => name);

  test("saves a recipe, lists it, and deletes it", async () => {
    const api = spatialApi();
    expect(await api.read("GET", "/api/patterns")).toEqual({ patterns: [] });
    const { ok, pattern, patterns } = await api.read("POST", "/api/patterns", draftOf(EMBERS));
    expect([ok, pattern, patterns]).toEqual([true, { ...EMBERS, id: expect.any(String) }, [pattern]]);
    expect(await api.read("GET", "/api/patterns")).toEqual({ patterns: [pattern] });
    expect(await api.read("DELETE", `/api/patterns/${pattern.id}`)).toEqual({ ok: true, pattern, patterns: [] });
    expect((await api.call("DELETE", `/api/patterns/${pattern.id}`)).status).toBe(400);
  });

  test("a saved recipe with the same id is replaced", async () => {
    const api = spatialApi({ recipes: [EMBERS] });
    expect(names((await api.read("POST", "/api/patterns", { ...EMBERS, name: "Dim embers" })).patterns)).toEqual(["Dim embers"]);
  });

  test("a preview reaches the pages with an id, and changes no lamp and no file", async () => {
    const api = spatialApi();
    const { ok, recipe, pages } = await api.read("POST", "/api/patterns/preview", draftOf(EMBERS));
    expect([ok, recipe, pages]).toEqual([true, { ...EMBERS, id: expect.stringMatching(/./) }, 1]);
    expect(api.previews).toEqual([recipe]);
    // One that is sent again to change it stays the same recipe.
    expect((await api.read("POST", "/api/patterns/preview", recipe)).recipe).toEqual(recipe);
    expect([api.rig.log, api.rig.owner.spatial.status(), await api.rig.patterns.list()]).toEqual([[], null, []]);
  });

  test("a preview and a save need no bridge", async () => {
    const session = (): never => {
      throw new Error("not paired");
    };
    const post = (path: string) => new Request(`http://hue.local${path}`, { method: "POST", body: JSON.stringify(EMBERS) });
    const deps = { session, lamps: idleLamps(), spaceUndo: createSpaceUndo(), patterns: memoryPatterns() };
    expect(await (await handleApi(post("/api/patterns/preview"), deps))?.json()).toEqual({ ok: true, recipe: EMBERS, pages: 0 });
    expect((await handleApi(post("/api/patterns"), deps))?.status).toBe(200);
  });

  test.each<[string, unknown, string]>([
    ["that would flash", STROBE, "“Strobe” flashes"],
    ["without layers", { ...EMBERS, layers: [] }, "layers"],
    ["with a setting nobody knows", { ...EMBERS, blink: true }, "blink"],
  ])("a recipe %s is neither shown, saved, nor started", async (_name, recipe, message) => {
    const api = spatialApi();
    for (const [path, body] of [["/api/patterns/preview", recipe], ["/api/patterns", recipe], ["/api/spatial/start", { stage: "room-living", shader: recipe }]] as const) {
      const refused = await api.call("POST", path, body);
      expect([path, refused.status]).toEqual([path, 400]);
      if (path !== "/api/spatial/start" || recipe === STROBE) expect((await refused.json()).error).toContain(message);
    }
    expect([api.previews, await api.rig.patterns.list(), api.rig.owner.spatial.status(), api.rig.writes]).toEqual([[], [], null, []]);
  });

  test.each<[string, unknown]>([["by its id", EMBERS.id], ["by its name", "slow embers"], ["as a whole", EMBERS]])("starts a recipe %s, and the house tells every page how to draw it", async (_name, shader) => {
    const api = spatialApi({ recipes: [EMBERS] });
    expect((await api.read("POST", "/api/spatial/start", { stage: "room-living", shader })).running).toMatchObject({ stage: "Living room", shader: EMBERS });
    expect((await api.read("GET", "/api/house")).activeSpatial.shader).toEqual(EMBERS);
  });

  test("a signal says by its name which recipe keeps it from blinking", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spatial/start", { stage: "room-living", shader: EMBERS });
    expect((await api.read("POST", "/api/signal", { target: "The lamp-a" })).error).toStartWith("Slow embers is running in Living room");
  });
});

describe("spatial API", () => {
  const wave = { stage: "room-living", shader: "wave" };

  test("lists the stages, and nothing running", async () => {
    const api = spatialApi();
    const { stages, running } = await api.read("GET", "/api/spatial");
    expect(stages.map((stage: { name: string }) => stage.name)).toEqual(["Music area", "Living room", "Kitchen", "Both"]);
    expect(running).toBeNull();
  });

  test("starts a pattern, names it in the house, and stops it with the house as it was", async () => {
    const api = spatialApi();
    const before = structuredClone(api.rig.lamps);
    const started = await api.read("POST", "/api/spatial/start", { ...wave, stage: MIXED_AREA, speed: 0.5, intensity: 0 });
    expect(started.running).toMatchObject({ stage: "Music area", mode: "stream", speed: 0.5, intensity: 0 });
    expect((await api.read("GET", "/api/house")).activeSpatial).toMatchObject({ stageId: MIXED_AREA });
    Object.assign(api.rig.lamps["lamp-a"]!, { brightness: 1 });
    const stopped = await api.read("POST", "/api/spatial/stop");
    expect(stopped).toMatchObject({ ok: true, status: "stopped", warnings: [], house: { activeSpatial: null } });
    expect(stopped.house.lights.find((light: { id: string }) => light.id === "lamp-a").brightness).toBe(70);
    expect(api.rig.lamps).toEqual(before);
    expect(await api.read("POST", "/api/spatial/stop")).toMatchObject({ status: "idle" });
  });

  test.each([
    ["no stage", { shader: "wave" }],
    ["an unknown stage", { ...wave, stage: "attic" }],
    ["an unknown pattern", { ...wave, shader: "strobe" }],
    ["a speed that would let lightning flash too often", { ...wave, speed: 2.5 }],
    ["an intensity above 1", { ...wave, intensity: 1.5 }],
  ])("refuses a start with %s", async (_name, body) => {
    const api = spatialApi();
    expect((await api.call("POST", "/api/spatial/start", body)).status).toBe(400);
    expect(api.rig.writes).toEqual([]);
  });

  test("moves dots and puts them back", async () => {
    const api = spatialApi();
    const { stage } = await api.read("PUT", "/api/floorplan/room-living", { points: { "lamp-a": { x: 0.1, y: -1 } } });
    expect(stage.points[0]).toMatchObject({ id: "lamp-a", x: 0.1, y: -1 });
    expect((await api.read("DELETE", "/api/floorplan/room-living")).stage).toMatchObject({ moved: false });
    expect((await api.call("PUT", "/api/floorplan/room-living", { points: { "lamp-a": { x: 1.2, y: 0 } } })).status).toBe(400);
  });

  test.each([
    ["a write to one of its lamps", "PUT", "/api/lights/lamp-b", { brightness: 30 }],
    ["a write to its room", "PUT", "/api/rooms/room-living", { on: false }],
    ["a write to a zone that shares a lamp", "PUT", "/api/rooms/zone-both", { on: false }],
    ["putting its room back", "POST", "/api/rooms/room-living/restore", { lights: ["lamp-a", "lamp-b", "lamp-c", "plug-p"].map((id) => ({ id, on: false, brightness: null, xy: null, mirek: null, color: false })) }],
    ["a scene in its room", "POST", "/api/scenes/scene-1/recall", {}],
    ["a space", "POST", "/api/spaces/off", {}],
    ["an effect, wherever it is", "POST", "/api/animations", { room: "Kitchen", animation: "ember" }],
    ["a plain stream", "POST", "/api/entertainment/start", { area: MIXED_AREA }],
    ["a stop of the stream", "POST", "/api/entertainment/stop", {}],
    ["a typed command for its room", "POST", "/api/command", { text: "turn the living room off" }],
    ["a typed stop", "POST", "/api/command", { text: "stop" }],
  ])("%s ends the pattern first", async (_name, method, path, body) => {
    const api = spatialApi();
    await api.read("POST", "/api/spatial/start", wave);
    api.rig.log.length = 0;
    expect((await api.call(method, path, body)).status).toBe(200);
    expect(api.rig.engine.status()).toBeNull();
    // Its own restore comes before whatever the request writes.
    expect(api.rig.log.filter((line) => line.startsWith("write") || line.startsWith("start")).slice(0, 3).sort()).toEqual(["write lamp-a", "write lamp-b", "write lamp-c"]);
  });

  test.each([
    ["a lamp in another room", "PUT", "/api/lights/lamp-d", { brightness: 30 }],
    ["another room", "PUT", "/api/rooms/room-kitchen", { on: false }],
    ["a question", "POST", "/api/command", { text: "list the rooms" }],
    ["a command it cannot read", "POST", "/api/command", { text: "sing" }],
  ])("%s leaves the pattern running", async (_name, method, path, body) => {
    const api = spatialApi();
    await api.read("POST", "/api/spatial/start", wave);
    await api.call(method, path, body);
    expect(api.rig.engine.status()?.stageId).toBe("room-living");
  });

  test.each([
    ["an effect", "/api/animations", { room: "Living room", animation: "ember" }],
    ["a typed effect", "/api/command", { text: "animate the living room with ember" }],
  ])("%s that ends a pattern gives back the light from before the pattern", async (_name, path, body) => {
    const api = spatialApi();
    const before = structuredClone(api.rig.lamps);
    await api.read("POST", "/api/spatial/start", wave);
    // The house cache follows the bridge, so by now it holds a level the pattern wrote.
    Object.assign(api.rig.lamps["lamp-a"]!, { on: true, brightness: 1 });
    await api.rig.session.refreshLights();
    expect((await api.call("POST", path, body)).status).toBe(200);
    await api.rig.effects.stop();
    expect(api.rig.lamps).toEqual(before);
  });

  test("a typed stop says what it stopped", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/spatial/start", wave);
    expect(await api.read("POST", "/api/command", { text: "stop" })).toMatchObject({ result: { status: "stopped" } });
    expect(await api.read("POST", "/api/command", { text: "stop" })).toMatchObject({ result: { status: "idle" } });
  });
});

// The bridge can take a write and still say that a lamp may not have followed.
describe("a warning from the bridge", () => {
  const routes = [
    ["a write to one lamp", "lamp-a", "PUT", "/api/lights/lamp-a", { brightness: 30 }],
    ["a write to a room", "group-room-living", "PUT", "/api/rooms/room-living", { on: false }],
    ["a scene", "scene-1", "POST", "/api/scenes/scene-1/recall", {}],
    ["a typed command for a room", "group-room-living", "POST", "/api/command", { text: "turn the living room off" }],
    ["a typed scene", "scene-1", "POST", "/api/command", { text: "play relax in the living room" }],
  ] as const;

  test.each(routes)("about %s is in the answer", async (_name, id, method, path, body) => {
    const api = spatialApi();
    api.rig.trouble[id] = "warns";
    expect(await api.read(method, path, body)).toMatchObject({ ok: true, warnings: [`${id} may not have followed`] });
  });

  test.each(routes)("is absent when %s goes well", async (_name, _id, method, path, body) => {
    expect(await spatialApi().read(method, path, body)).toMatchObject({ ok: true, warnings: [] });
  });

  test.each([
    ["the stop route", "/api/animations", { room: "Living room", animation: "ember" }, "/api/animations/stop"],
    ["the stop route of a pattern", "/api/spatial/start", { stage: "room-living", shader: "wave" }, "/api/spatial/stop"],
  ])("about a lamp that did not go back is in the answer of %s", async (_name, start, body, stop) => {
    const api = spatialApi();
    await api.read("POST", start, body);
    await api.rig.clock.advance(100);
    api.rig.trouble["lamp-b"] = "refuses";
    expect(await api.read("POST", stop)).toMatchObject({ ok: true, status: "stopped", warnings: ["bridge returned HTTP 503"] });
    expect(api.rig.lamps["lamp-a"]?.brightness).toBe(70);
  });

  test("is absent from a command that writes nothing", async () => {
    expect(await spatialApi().read("POST", "/api/command", { text: "list the rooms" })).toMatchObject({ result: { kind: "house" }, warnings: [] });
  });
});

describe("a room effect and other requests", () => {
  const start = (api: ReturnType<typeof spatialApi>, room: string) => api.read("POST", "/api/animations", { room, animation: "ember" });

  // Oracle: the order of the writes. Nothing the effect sends may come after what was asked for.
  test.each([
    ["a write to one of its lamps", "PUT", "/api/lights/lamp-b", { on: false }],
    ["a write to its room", "PUT", "/api/rooms/room-living", { on: false }],
    ["a write to a zone that shares a lamp", "PUT", "/api/rooms/zone-both", { on: false }],
    ["putting its room back", "POST", "/api/rooms/room-living/restore", { lights: ["lamp-a", "lamp-b", "lamp-c", "plug-p"].map((id) => ({ id, on: false, brightness: null, xy: null, mirek: null, color: false })) }],
    ["a scene in its room", "POST", "/api/scenes/scene-1/recall", {}],
    ["a space", "POST", "/api/spaces/off", {}],
    ["a typed command for its room", "POST", "/api/command", { text: "turn the living room off" }],
    ["a typed scene in its room", "POST", "/api/command", { text: "play relax in the living room" }],
    ["a bulb effect in its room", "POST", "/api/rooms/room-living/effect", { effect: "candle" }],
  ])("%s ends the effect first, and lasts", async (_name, method, path, body) => {
    const api = spatialApi();
    await start(api, "Living room");
    expect((await api.call(method, path, body)).status).toBe(200);
    expect(phases(api)).toEqual(["step", "restore", "request"]);
    expect(api.rig.effects.status()).toBeNull();
  });

  test.each([
    ["a lamp in another room", "PUT", "/api/lights/lamp-d", { brightness: 30 }],
    ["another room", "PUT", "/api/rooms/room-kitchen", { on: false }],
    ["a typed command for another room", "POST", "/api/command", { text: "turn the kitchen off" }],
    ["a question", "POST", "/api/command", { text: "list the rooms" }],
    ["a command it cannot read", "POST", "/api/command", { text: "sing" }],
    ["a scene that does not exist", "POST", "/api/scenes/scene-gone/recall", {}],
  ])("%s leaves the effect running", async (_name, method, path, body) => {
    const api = spatialApi();
    await start(api, "Living room");
    await api.call(method, path, body);
    expect((await api.read("GET", "/api/house")).activeAnimation).toMatchObject({ roomId: "room-living" });
  });

  test.each([
    ["the stop route", "/api/animations/stop", {}],
    ["a typed stop", "/api/command", { text: "stop" }],
  ])("%s answers once the lamps are back, with the house as it was", async (_name, path, body) => {
    const api = spatialApi();
    const before = (await api.read("GET", "/api/house")).lights;
    await start(api, "Living room");
    const stopped = await api.read("POST", path, body);
    expect(phases(api)).toEqual(["step", "restore"]);
    expect(stopped.house.lights).toEqual(before);
  });
});

describe("bulb effects API", () => {
  test("starts an effect on one light, and the house says so", async () => {
    const api = spatialApi();
    const answer = await api.read("PUT", "/api/lights/lamp-a", { effect: "fire", brightness: 70 });
    expect(answer).toMatchObject({ ok: true, warnings: [] });
    expect(answer.house.lights[0]).toMatchObject({ id: "lamp-a", on: true, brightness: 70, activeEffect: "fire" });
  });

  test("starts an effect on the lamps of a room that have it, and ends it", async () => {
    const api = spatialApi();
    const running = async (effect: string) => (await api.read("POST", "/api/rooms/room-living/effect", { effect })).house.lights.map((light: any) => light.activeEffect);
    expect(await running("candle")).toEqual(["candle", null, "candle", null, null]);
    expect(api.rig.writes.map(({ id }) => id)).toEqual(["lamp-a", "lamp-c"]);
    expect(await running("no_effect")).toEqual([null, null, null, null, null]);
    expect(api.rig.lamps["lamp-a"]).toMatchObject({ on: true, brightness: 70 });
  });

  test("reaches the lamps of a zone", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/rooms/zone-both/effect", { effect: "sparkle" });
    expect(api.rig.writes.map(({ id }) => id)).toEqual(["lamp-d"]);
  });

  test.each([
    ["an effect the light does not have", "PUT", "/api/lights/lamp-a", { effect: "sparkle" }, "The lamp-a does not have the sparkle effect; it has candle, fire, prism"],
    ["an effect on a light that has none", "PUT", "/api/lights/lamp-b", { effect: "candle" }, "The lamp-b has no effects of its own"],
    ["an effect no lamp in the room has", "POST", "/api/rooms/room-living/effect", { effect: "sparkle" }, "no lamp in Living room has the sparkle effect"],
    ["a room that does not exist", "POST", "/api/rooms/room-gone/effect", { effect: "candle" }, "no room matches that id"],
    ["a room effect without a name", "POST", "/api/rooms/room-living/effect", {}, "effect"],
  ])("refuses %s, and writes nothing", async (_name, method, path, body, message) => {
    const api = spatialApi();
    const response = await api.call(method, path, body);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(message);
    expect(api.rig.writes).toEqual([]);
  });

  // The cached house holds the level of a step by then, and the bulb would stay at it.
  test("for a room starts at the levels from before a running room effect", async () => {
    const api = spatialApi();
    await api.read("POST", "/api/animations", { room: "Living room", animation: "breathe" });
    expect((await api.read("GET", "/api/house")).lights[0].brightness).toBe(28);
    await api.read("POST", "/api/rooms/room-living/effect", { effect: "candle" });
    expect(api.rig.lamps["lamp-a"]).toMatchObject({ brightness: 70, effect: "candle" });
  });

  // Refused before the write, or the running light would have ended for nothing.
  test.each([
    ["PUT", "/api/lights/lamp-b"],
    ["POST", "/api/rooms/room-living/effect"],
  ])("a refused %s %s leaves a running room effect alone", async (method, path) => {
    const api = spatialApi();
    await api.read("POST", "/api/animations", { room: "Living room", animation: "ember" });
    expect((await api.call(method, path, { effect: "sparkle" })).status).toBe(400);
    expect(api.rig.effects.status()).not.toBeNull();
  });

  // Oracle: the lamps from before. `effect` is the lamp's own record in the stand-in bridge.
  test.each([
    ["a room effect", "/api/animations", { room: "Living room", animation: "breathe" }, "/api/animations/stop"],
    ["a light pattern", "/api/spatial/start", { stage: "room-living", shader: "wave" }, "/api/spatial/stop"],
    ["a space", "/api/spaces/off", {}, "/api/spaces/undo"],
  ])("goes on after %s is over", async (_name, start, body, stop) => {
    const api = spatialApi();
    await api.read("POST", "/api/rooms/room-living/effect", { effect: "candle" });
    // Off, but it keeps the effect for when it comes on.
    await api.read("PUT", "/api/lights/lamp-c", { on: false });
    const before = structuredClone(api.rig.lamps);
    expect([before["lamp-a"]?.effect, before["lamp-c"]?.effect]).toEqual(["candle", "candle"]);
    await api.read("POST", start, body);
    await api.rig.clock.advance(1_000);
    expect(api.rig.lamps).not.toEqual(before);
    await api.read("POST", stop);
    expect(api.rig.lamps).toEqual(before);
  });

  test("goes on after its room was put back", async () => {
    const api = spatialApi();
    const lights = (await api.read("POST", "/api/rooms/room-kitchen/effect", { effect: "sparkle" })).house.lights.filter(({ id }: { id: string }) => id === "lamp-d");
    const before = structuredClone(api.rig.lamps["lamp-d"]);
    await api.read("PUT", "/api/rooms/room-kitchen", { xy: { x: 0.2, y: 0.6 }, brightness: 12 });
    expect(api.rig.lamps["lamp-d"]?.effect).toBeUndefined();
    await api.read("POST", "/api/rooms/room-kitchen/restore", { lights });
    expect(api.rig.lamps["lamp-d"]).toEqual(before);
  });
});

describe("signal API", () => {
  /** Asks, and lets the clock run until the answer is there. */
  async function ask(api: ReturnType<typeof spatialApi>, method: string, path: string, body?: unknown): Promise<any> {
    const answer = api.read(method, path, body);
    await runUntil(api.rig.clock, answer);
    return answer;
  }
  async function midSignal(target: string) {
    const api = spatialApi({ writeMs: 20 });
    const before = structuredClone(api.rig.lamps);
    const answer = api.read("POST", "/api/signal", { target });
    // The request is read outside the clock.
    while (api.rig.writes.length === 0) await new Promise((resolve) => setImmediate(resolve));
    await api.rig.clock.advance(700);
    expect(api.rig.lamps["lamp-a"]).not.toEqual(before["lamp-a"]);
    return { api, before, answer };
  }

  test("blinks a lamp, and answers when it is back", async () => {
    const api = spatialApi();
    const before = structuredClone(api.rig.lamps);
    expect(await ask(api, "POST", "/api/signal", { target: "The lamp-a", color: "green", pulses: 1, style: "pulse" })).toEqual({ ok: true, target: "The lamp-a", lamps: ["The lamp-a"], status: "done", warnings: [] });
    expect(api.rig.writes.map(({ body }) => (body.dimming as { brightness: number }).brightness)).toEqual([80, 10, 70]);
    expect(api.rig.lamps).toEqual(before);
  });

  test.each([
    ["no target", {}],
    ["an unknown target", { target: "garage" }],
    ["an unknown color", { target: "lamp-a", color: "mauve" }],
    ["too many pulses", { target: "lamp-a", pulses: 5 }],
    ["an unknown style", { target: "lamp-a", style: "strobe" }],
  ])("refuses %s and leaves the bridge alone", async (_name, body) => {
    const api = spatialApi();
    expect((await api.call("POST", "/api/signal", body)).status).toBe(400);
    expect(api.rig.writes).toEqual([]);
  });

  // Oracle: a second house that hears only this request. So the request lands last, and nothing of the signal is left.
  test.each([
    ["a write to its lamp", "PUT", "/api/lights/lamp-a", { brightness: 30 }],
    ["a write to its room", "PUT", "/api/rooms/room-living", { on: false }],
    ["a write to a zone that shares a lamp", "PUT", "/api/rooms/zone-both", { brightness: 55 }],
    ["putting its room back", "POST", "/api/rooms/room-living/restore", { lights: ["lamp-a", "lamp-b", "lamp-c", "plug-p"].map((id) => ({ id, on: false, brightness: null, xy: null, mirek: null, color: false })) }],
    ["a scene in its room", "POST", "/api/scenes/scene-1/recall", {}],
    ["a space", "POST", "/api/spaces/off", {}],
    ["a typed command for its room", "POST", "/api/command", { text: "turn the living room off" }],
    ["a bulb effect in its room", "POST", "/api/rooms/room-living/effect", { effect: "candle" }],
    ["a bulb effect on its lamp", "PUT", "/api/lights/lamp-a", { effect: "fire", brightness: 20 }],
  ])("%s ends the signal and lasts", async (_name, method, path, body) => {
    const { api, answer } = await midSignal("Living room");
    expect(await ask(api, method, path, body)).toMatchObject({ ok: true });
    expect((await answer).status).toBe("cancelled");
    const written = api.rig.writes.length;
    await api.rig.clock.advance(10_000);
    expect(api.rig.writes).toHaveLength(written);
    const oracle = spatialApi();
    await oracle.read(method, path, body);
    expect(api.rig.lamps).toEqual(oracle.rig.lamps);
  });

  test("undoing a space after a signal gives back the light from before both", async () => {
    const { api, before } = await midSignal("Living room");
    await ask(api, "POST", "/api/spaces/off", {});
    await ask(api, "POST", "/api/spaces/undo");
    expect(api.rig.lamps).toEqual(before);
  });

  test("a bulb effect goes on after a signal, and the house shows it all along", async () => {
    const api = spatialApi({ writeMs: 20 });
    await ask(api, "PUT", "/api/lights/lamp-a", { effect: "candle", brightness: 70 });
    const before = structuredClone(api.rig.lamps);
    const written = api.rig.writes.length;
    const answer = api.read("POST", "/api/signal", { target: "lamp-a" });
    while (api.rig.writes.length === written) await new Promise((resolve) => setImmediate(resolve));
    await api.rig.clock.advance(100);
    expect(api.rig.lamps["lamp-a"]?.effect).toBeUndefined();
    expect((await api.read("GET", "/api/house")).lights[0].activeEffect).toBe("candle");
    await runUntil(api.rig.clock, answer);
    expect(api.rig.lamps).toEqual(before);
  });

  test("the house does not show a signal", async () => {
    const quiet = (await spatialApi().read("GET", "/api/house")).lights;
    const { api } = await midSignal("Living room");
    expect((await api.read("GET", "/api/house")).lights).toEqual(quiet);
    expect((await ask(api, "PUT", "/api/lights/lamp-d", { on: false })).house.lights.slice(0, 4)).toEqual(quiet.slice(0, 4));
  });

  test("a space saved from the house in the middle of a signal has the light from before it", async () => {
    const save = { title: "Now", current: true };
    const quiet = (await spatialApi().read("POST", "/api/spaces", save)).space.actions;
    const { api } = await midSignal("Living room");
    await api.read("GET", "/api/house");
    expect((await api.read("POST", "/api/spaces", save)).space.actions).toEqual(quiet);
  });
});

test("the health check names the app, and asks no bridge", async () => {
  const response = await handleApi(new Request("http://hue.local/api/health"), {
    session: () => {
      throw new Error("not paired");
    },
  });
  expect([response?.status, await response?.json()]).toEqual([200, { app: "better-hue-lights" }]);
});

test("the health check also reports on the lamps when there is a diary, and still asks no bridge", async () => {
  const transition = { at: "2026-01-05T10:00:00.000Z", lightId: "light-a", name: "Counter", reachable: false };
  const light = { lightId: "light-a", name: "Counter", currentReachable: false, lastChangedAt: transition.at, drops7d: 1, totalOfflineMs7d: 60_000, tag: "healthy" as const };
  const response = await handleApi(new Request("http://hue.local/api/health"), {
    session: () => {
      throw new Error("not paired");
    },
    health: async () => ({ lights: [light], recent: [transition] }),
  });
  expect([response?.status, await response?.json()]).toEqual([200, { app: "better-hue-lights", lights: [light], recent: [transition] }]);
});

/** What reached the bridge, by the fade each sender uses, with repeats left out. */
function phases(api: ReturnType<typeof spatialApi>): string[] {
  const names = api.rig.writes.map(({ body }) => {
    const fade = (body.dynamics as { duration: number } | undefined)?.duration;
    return fade === 700 ? "step" : fade === 500 ? "restore" : "request";
  });
  return names.filter((name, index) => name !== names[index - 1]);
}

function spatialApi(options: BridgeOptions = {}, stored: Space[] | null = null) {
  const rig = createSpatialRig(options);
  const spaces = createSpaces({ read: async () => stored, write: async () => undefined });
  const spaceUndo = createSpaceUndo();
  const previews: PatternRecipe[] = [];
  const preview = (recipe: PatternRecipe): number => previews.push(recipe);
  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const init = body === undefined ? { method } : { method, body: JSON.stringify(body) };
    const response = await handleApi(new Request(`http://hue.local${path}`, init), { session: () => rig.session, patterns: rig.patterns, preview, lamps: rig.owner, spaces, spaceUndo });
    if (response === null) throw new Error("not an API route");
    return response;
  }
  return { rig, previews, call, read: async (method: string, path: string, body?: unknown): Promise<any> => (await call(method, path, body)).json() };
}

const AREA = "5d0c1f3a-6b2e-4c47-9a18-3e7f20b4d601";

function entertainmentApi(ports: Partial<LampPorts> = {}) {
  const writes: string[] = [];
  const packets: Buffer[] = [];
  const session = fakeSession([]);
  session.credentials.clientKey = "00112233445566778899aabbccddeeff";
  session.request = async (call) => {
    if (call.body !== undefined) writes.push(call.body);
    const channels = [-1, 1].map((x, channel_id) => ({ channel_id, position: { x, y: 0, z: 0.5 } }));
    const area = { id: AREA, metadata: { name: "Music area" }, configuration_type: "music", status: "inactive", channels, light_services: [{ rid: "light-a", rtype: "light" }] };
    return JSON.stringify({ errors: [], data: call.method === "GET" ? [area] : [] });
  };
  const lamps = idleLamps({ openLink: async () => ({ send: (packet) => packets.push(packet), close: async () => undefined }), ...ports });
  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const init = body === undefined ? { method } : { method, body: JSON.stringify(body) };
    const response = await handleApi(new Request(`http://hue.local${path}`, init), { session: () => session, lamps });
    if (response === null) throw new Error("not an API route");
    return response;
  }
  return { call, writes, packets };
}

function spacesApi() {
  const calls: Array<{ method: string; path: string; body?: string }> = [];
  let stored: Space[] | null = null;
  const spaces = createSpaces({
    read: async () => stored,
    write: async (next) => {
      stored = next;
    },
  });
  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const init = body === undefined ? { method } : { method, body: JSON.stringify(body) };
    const response = await handleApi(new Request(`http://hue.local${path}`, init), { session: () => fakeSession(calls), spaces });
    if (response === null) throw new Error("not an API route");
    return response;
  }
  return { calls, call, list: async () => ((await (await call("GET", "/api/spaces")).json()) as { spaces: Space[] }).spaces };
}

const bridgeRooms = JSON.stringify({
  errors: [],
  data: [
    {
      id: "room-kitchen",
      metadata: { name: "Kitchen" },
      children: [{ rid: "device-1", rtype: "device" }],
      services: [{ rid: "group-kitchen", rtype: "grouped_light" }],
    },
  ],
});

const bridgeLights = JSON.stringify({
  errors: [],
  data: [
    {
      id: "light-a",
      owner: { rid: "device-1", rtype: "device" },
      metadata: { name: "Counter" },
      on: { on: true },
      dimming: { brightness: 70 },
    },
  ],
});

const bridgeScenes = JSON.stringify({
  errors: [],
  data: [
    {
      id: "scene-1",
      metadata: { name: "Energize" },
      group: { rid: "room-kitchen", rtype: "room" },
    },
  ],
});

const bridgeZigbee = JSON.stringify({
  errors: [],
  data: [{ owner: { rid: "device-1", rtype: "device" }, status: "connected" }],
});

function recall(session: HueSession, body: unknown, lamps = idleLamps()) {
  const init = body === undefined ? { method: "POST" } : { method: "POST", body: JSON.stringify(body) };
  return handleApi(new Request("http://hue.local/api/scenes/scene-1/recall", init), { session: () => session, lamps });
}

function cachedBridge() {
  const calls: string[] = [];
  const bodies: string[] = [];
  const session = createSession(
    {
      bridgeHost: "bridge.example",
      bridgeId: "001788FFFE123456",
      applicationKey: "secret-application-key",
      clientKey: "secret-client-key",
    },
    async (call) => {
      calls.push(`${call.method} ${call.path}`);
      if (call.body !== undefined) bodies.push(call.body);
      if (call.method === "GET" && call.path === "/clip/v2/resource/room") return bridgeRooms;
      if (call.method === "GET" && call.path === "/clip/v2/resource/light") return bridgeLights;
      if (call.method === "GET" && call.path === "/clip/v2/resource/scene") return bridgeScenes;
      if (call.method === "GET" && call.path === "/clip/v2/resource/zigbee_connectivity") return bridgeZigbee;
      return JSON.stringify({ errors: [], data: [] });
    },
  );
  return { session, calls, bodies };
}
