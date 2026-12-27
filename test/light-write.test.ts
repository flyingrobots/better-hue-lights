import { describe, expect, test } from "bun:test";
import type { House } from "../src/house.ts";
import type { HueSession } from "../src/hue-session.ts";
import { lightPatchSchema, playScene, restorePatch, restoreRoomLights, roomPatchSchema, roomRestoreSchema, sceneRecallSchema, writeLight, writeRoom } from "../src/light-write.ts";

describe("restoring a light", () => {
  // The bridge reports xy in both modes. mirek is null only when the lamp shows a color.
  test("a white-mode light goes back to its warmth", () => {
    expect(restorePatch({ id: "light-a", on: true, brightness: 40, xy: { x: 0.46, y: 0.41 }, mirek: 370, color: true })).toEqual({
      on: true,
      brightness: 40,
      mirek: 370,
    });
  });

  test("a color-mode light goes back to its xy", () => {
    expect(restorePatch({ id: "light-a", on: true, brightness: 40, xy: { x: 0.2, y: 0.1 }, mirek: null, color: true })).toEqual({
      on: true,
      brightness: 40,
      xy: { x: 0.2, y: 0.1 },
    });
  });

  test("an unusable warmth falls back to the xy", () => {
    expect(restorePatch({ id: "light-a", on: true, brightness: null, xy: { x: 0.2, y: 0.1 }, mirek: 900, color: true })).toEqual({
      on: true,
      xy: { x: 0.2, y: 0.1 },
    });
  });
});

describe("room patch", () => {
  test("accepts a warmth on its own", () => {
    expect(roomPatchSchema.parse({ mirek: 370 })).toEqual({ mirek: 370 });
  });

  test("accepts a color on its own", () => {
    expect(roomPatchSchema.parse({ xy: { x: 0.2, y: 0.1 } })).toEqual({ xy: { x: 0.2, y: 0.1 } });
  });

  test("keeps power and brightness alongside a color", () => {
    const patch = { on: true, brightness: 40, xy: { x: 0.2, y: 0.1 } };
    expect(roomPatchSchema.parse(patch)).toEqual(patch);
  });

  test.each([
    ["no fields", {}],
    ["a warmth below 153 mirek", { mirek: 152 }],
    ["a warmth above 500 mirek", { mirek: 501 }],
    ["a fractional warmth", { mirek: 370.5 }],
    ["an xy outside 0 to 1", { xy: { x: 1.2, y: 0.3 } }],
    ["half an xy", { xy: { x: 0.2 } }],
    ["a warmth and a color together", { mirek: 370, xy: { x: 0.2, y: 0.1 } }],
  ])("rejects %s", (_name, patch) => {
    expect(roomPatchSchema.safeParse(patch).success).toBe(false);
  });
});

describe("room write", () => {
  test("sends a warmth to the room's grouped light without changing its power", async () => {
    const bridge = recordingSession();
    await writeRoom(bridge.session, house, "room-kitchen", { mirek: 370 });
    expect(bridge.calls).toEqual([
      {
        method: "PUT",
        path: "/clip/v2/resource/grouped_light/group-kitchen",
        body: { dynamics: { duration: 400 }, color_temperature: { mirek: 370 } },
      },
    ]);
  });

  test("sends a color to the room's grouped light and turns it on when asked", async () => {
    const bridge = recordingSession();
    await writeRoom(bridge.session, house, "room-kitchen", { on: true, xy: { x: 0.2, y: 0.1 } });
    expect(bridge.calls).toEqual([
      {
        method: "PUT",
        path: "/clip/v2/resource/grouped_light/group-kitchen",
        body: { dynamics: { duration: 400 }, on: { on: true }, color: { xy: { x: 0.2, y: 0.1 } } },
      },
    ]);
  });
});

// The bridge's own limit for dynamics.duration is 6,000,000 ms.
describe("a fade", () => {
  const schemas = [
    ["a light", lightPatchSchema, { on: true }],
    ["a room", roomPatchSchema, { on: true }],
    ["a scene", sceneRecallSchema, {}],
    ["putting a room back", roomRestoreSchema, { lights: [] }],
  ] as const;

  test.each(schemas)("for %s can last from nothing to 100 minutes", (_name, schema, rest) => {
    const takes = (durationMs: unknown) => schema.safeParse({ ...rest, durationMs }).success;
    expect([0, 1, 6_000_000].map(takes)).toEqual([true, true, true]);
    expect([-1, 0.5, 6_000_001, "400", null].map(takes)).toEqual([false, false, false, false, false]);
  });

  test("is not a change on its own", () => {
    expect([lightPatchSchema, roomPatchSchema].map((schema) => schema.safeParse({ durationMs: 1_000 }).success)).toEqual([false, false]);
  });

  test.each<[string, (session: HueSession) => Promise<unknown>, unknown]>([
    ["a light", (session) => writeLight(session, "light-a", { brightness: 20, durationMs: 1_800_000 }), { dynamics: { duration: 1_800_000 }, on: { on: true }, dimming: { brightness: 20 } }],
    ["a light, at once", (session) => writeLight(session, "light-a", { on: false, durationMs: 0 }), { dynamics: { duration: 0 }, on: { on: false } }],
    ["a light, with no time named", (session) => writeLight(session, "light-a", { on: false }), { dynamics: { duration: 400 }, on: { on: false } }],
    ["a room", (session) => writeRoom(session, house, "room-kitchen", { brightness: 20, durationMs: 1_800_000 }), { dynamics: { duration: 1_800_000 }, on: { on: true }, dimming: { brightness: 20 } }],
    ["a scene", (session) => playScene(session, "scene-a", false, 1_800_000), { recall: { action: "active", duration: 1_800_000 } }],
    ["a scene, at once", (session) => playScene(session, "scene-a", false, 0), { recall: { action: "active", duration: 0 } }],
    ["a moving scene", (session) => playScene(session, "scene-a", true, 5_000), { recall: { action: "dynamic_palette", duration: 5_000 } }],
    ["a scene, with no time named", (session) => playScene(session, "scene-a", false), { recall: { action: "active" } }],
  ])("is sent for %s", async (_name, work, body) => {
    const bridge = recordingSession();
    await work(bridge.session);
    expect(bridge.calls.map((call) => call.body)).toEqual([body]);
  });

  test("puts every light of a room back in the same time", async () => {
    const bridge = recordingSession();
    const lit: House = { ...house, rooms: [{ ...house.rooms[0]!, lightIds: ["light-a", "light-b"] }] };
    const lights = ["light-a", "light-b"].map((id) => ({ id, on: false, brightness: null, mirek: null, xy: null, color: false }));
    await restoreRoomLights(bridge.session, lit, "room-kitchen", lights, 0);
    expect(bridge.calls.map((call) => call.body)).toEqual([{ dynamics: { duration: 0 }, on: { on: false } }, { dynamics: { duration: 0 }, on: { on: false } }]);
  });
});

const house: House = {
  homeGroupedLightId: null,
  rooms: [{ id: "room-kitchen", kind: "room", name: "Kitchen", groupedLightId: "group-kitchen", lightIds: [] }],
  lights: [],
  scenes: [],
};

function recordingSession() {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const session: HueSession = {
    credentials: { bridgeHost: "bridge.example", bridgeId: "001788FFFE123456", applicationKey: "app", clientKey: "client" },
    request: async (call) => {
      calls.push({ method: call.method, path: call.path, body: JSON.parse(call.body ?? "null") });
      return JSON.stringify({ errors: [], data: [] });
    },
    snapshot: async () => house,
    refreshLights: async () => house,
  };
  return { session, calls };
}
