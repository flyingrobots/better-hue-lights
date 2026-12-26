import { describe, expect, test } from "bun:test";
import type { House } from "../src/house.ts";
import type { HueSession } from "../src/hue-session.ts";
import { restorePatch, roomPatchSchema, writeRoom } from "../src/light-write.ts";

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
