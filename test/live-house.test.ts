import { describe, expect, test } from "bun:test";
import type { House, HouseLight } from "../web/src/lib/api.ts";
import { createEchoHold, followBridgeScenes, isOlder, mergeHousePatch } from "../web/src/lib/live-house.ts";
import type { RoomSceneState } from "../web/src/lib/scene-audition.ts";
import { createClock } from "./support/clock.ts";

const lamp: HouseLight = { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true };

function houseWith(active: string | null): House {
  return {
    revision: 4,
    rooms: [{ id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] }],
    lights: [lamp, { ...lamp, id: "light-b" }],
    scenes: ["relax", "read"].map((id) => ({ id, name: id, roomId: "room-k", roomName: "Kitchen", colors: [], allocation: [], brightness: 50, mirek: null, active: id === active, hasPalette: false, dynamic: false })),
  };
}

function shows(activeSceneId: string | null): Record<string, RoomSceneState> {
  return { "room-k": { activeSceneId, previewSceneId: null, snapshot: null } };
}

describe("merging a live patch", () => {
  test("replaces the changed lights and scene states and keeps the rest", () => {
    const before = houseWith("relax");
    const next = mergeHousePatch(before, { revision: 9, lights: [{ ...lamp, on: false }], scenes: [{ id: "relax", active: true, dynamic: true }] });
    expect(next.revision).toBe(9);
    expect(next.lights).toEqual([{ ...lamp, on: false }, { ...lamp, id: "light-b" }]);
    expect(next.scenes.map((scene) => [scene.active, scene.dynamic])).toEqual([[true, true], [false, false]]);
    expect(next.rooms).toBe(before.rooms);
  });

  test("a write response older than the last patch counts as older", () => {
    expect(isOlder({ revision: 3 }, { revision: 4 })).toBe(true);
    expect(isOlder({ revision: 4 }, { revision: 4 })).toBe(false);
    expect(isOlder({}, { revision: 4 })).toBe(false);
  });
});

describe("following the bridge's active scene", () => {
  test("a scene started elsewhere becomes the active one", () => {
    expect(followBridgeScenes(shows("relax"), houseWith("relax"), houseWith("read"))).toEqual(shows("read"));
  });

  test("a scene the bridge ended stops showing as active", () => {
    expect(followBridgeScenes(shows("relax"), houseWith("relax"), houseWith(null))).toEqual(shows(null));
  });

  test("an uncommitted preview is left alone", () => {
    const previewing = { "room-k": { activeSceneId: "relax", previewSceneId: "read", snapshot: { roomId: "room-k", activeSceneId: "relax", dynamic: false, lights: [] } } };
    expect(followBridgeScenes(previewing, houseWith("relax"), houseWith("read"))).toBe(previewing);
  });

  test("the end of a cancelled preview does not clear the scene it went back to", () => {
    const back = shows("relax");
    expect(followBridgeScenes(back, houseWith("read"), houseWith(null))).toBe(back);
  });
});

describe("holding a finished write", () => {
  const off = (house: House): House => ({ ...house, lights: house.lights.map((light) => ({ ...light, on: false })) });
  const on = (house: House): House => ({ ...house, lights: house.lights.map((light) => ({ ...light, on: true })) });

  test("covers late echoes, then lets the bridge through", async () => {
    const clock = createClock();
    let expired = 0;
    const hold = createEchoHold({ holdMs: 1_500, setTimer: clock.setTimer, expired: () => (expired += 1) });
    hold.keep("light:a", off);
    await clock.advance(1_499);
    expect(hold.apply(houseWith(null)).lights[0]?.on).toBe(false);
    await clock.advance(1);
    expect(hold.apply(houseWith(null)).lights[0]?.on).toBe(true);
    expect(expired).toBe(1);
  });

  test("the newest write wins, even when it reuses an earlier key", () => {
    const hold = createEchoHold({ holdMs: 1_500, setTimer: createClock().setTimer, expired: () => undefined });
    hold.keep("light:a", on);
    hold.keep("room:k", off);
    hold.keep("light:a", on);
    expect(hold.apply(houseWith(null)).lights[0]?.on).toBe(true);
  });

  test("clearing drops every hold", () => {
    const hold = createEchoHold({ holdMs: 1_500, setTimer: createClock().setTimer, expired: () => undefined });
    hold.keep("light:a", off);
    hold.clear();
    expect(hold.apply(houseWith(null)).lights[0]?.on).toBe(true);
  });
});
