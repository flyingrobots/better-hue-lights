import { describe, expect, test } from "bun:test";
import type { House, HouseLight } from "../src/house.ts";
import { applyHouseEvents, diffHouse, groupsDisagree } from "../src/house-events.ts";

const devices = new Map([["light-a", "device-1"], ["light-b", "device-2"]]);

function lamp(id: string, over: Partial<HouseLight> = {}): HouseLight {
  return { id, name: id, roomName: "Kitchen", on: true, brightness: 70, color: true, xy: { x: 0.4, y: 0.4 }, mirek: 370, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true, ...over };
}

const house: House = {
  homeGroupedLightId: "group-home",
  rooms: [{ id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a", "light-b"] }],
  lights: [lamp("light-a"), lamp("light-b", { on: false })],
  scenes: [{ id: "scene-a", name: "Relax", roomId: "room-k", roomName: "Kitchen", colors: [], allocation: [], brightness: 50, mirek: null, active: true, hasPalette: false, dynamic: false }],
};

describe("applying bridge events", () => {
  test("changes only the named fields of the named light", () => {
    const next = applyHouseEvents(house, [{ kind: "light", id: "light-a", brightness: 20 }], devices);
    expect(next.lights).toEqual([lamp("light-a", { brightness: 20 }), house.lights[1]!]);
    expect(house.lights[0]?.brightness).toBe(70);
  });

  test("a color event clears the warmth", () => {
    const next = applyHouseEvents(house, [{ kind: "light", id: "light-a", xy: { x: 0.2, y: 0.1 }, mirek: null }], devices);
    expect(next.lights[0]).toMatchObject({ xy: { x: 0.2, y: 0.1 }, mirek: null });
  });

  test("a bulb effect that starts or ends reaches the open pages as a patch", () => {
    const candle = applyHouseEvents(house, [{ kind: "light", id: "light-a", activeEffect: "candle" }], devices);
    expect(candle.lights[0]?.activeEffect).toBe("candle");
    expect(diffHouse(house, candle)).toEqual({ kind: "patch", lights: [candle.lights[0]!], scenes: [] });
    const over = applyHouseEvents(candle, [{ kind: "light", id: "light-a", activeEffect: null }], devices);
    expect(over.lights[0]?.activeEffect).toBeNull();
  });

  test("marks a scene inactive", () => {
    expect(applyHouseEvents(house, [{ kind: "scene", id: "scene-a", active: false, dynamic: false }], devices).scenes[0]?.active).toBe(false);
  });

  test("an active scene can start and stop moving", () => {
    const moving = applyHouseEvents(house, [{ kind: "scene", id: "scene-a", active: true, dynamic: true }], devices);
    expect(moving.scenes[0]).toMatchObject({ active: true, dynamic: true });
    expect(diffHouse(house, moving)).toEqual({ kind: "patch", lights: [], scenes: [{ id: "scene-a", active: true, dynamic: true }] });
    expect(applyHouseEvents(moving, [{ kind: "scene", id: "scene-a", active: true, dynamic: false }], devices).scenes[0]?.dynamic).toBe(false);
  });

  test("a zigbee drop marks the light on that device as unreachable", () => {
    const next = applyHouseEvents(house, [{ kind: "zigbee", deviceId: "device-2", reachable: false }], devices);
    expect(next.lights.map((light) => light.reachable)).toEqual([true, false]);
  });

  test("returns the same house when nothing changed", () => {
    expect(applyHouseEvents(house, [{ kind: "light", id: "light-a", on: true }, { kind: "light", id: "unknown", on: false }], devices)).toBe(house);
  });
});

describe("group power", () => {
  test("agrees when a lit room has a lit lamp", () => {
    expect(groupsDisagree(house, new Map([["group-k", true], ["group-home", true]]))).toBe(false);
  });

  test("disagrees when the room is reported off but a lamp shows on", () => {
    expect(groupsDisagree(house, new Map([["group-k", false]]))).toBe(true);
  });

  test("ignores a group this house does not know", () => {
    expect(groupsDisagree(house, new Map([["group-zone", false]]))).toBe(false);
  });
});

describe("house diff", () => {
  test("holds only the lights and scenes that changed", () => {
    const next = applyHouseEvents(house, [{ kind: "light", id: "light-a", on: false }, { kind: "scene", id: "scene-a", active: false, dynamic: false }], devices);
    expect(diffHouse(house, next)).toEqual({ kind: "patch", lights: [lamp("light-a", { on: false })], scenes: [{ id: "scene-a", active: false, dynamic: false }] });
  });

  test("is empty for an equal house read again from the bridge", () => {
    expect(diffHouse(house, structuredClone(house))).toEqual({ kind: "same" });
  });

  test("asks for the whole house when a scene was edited", () => {
    const edited = { ...house, scenes: house.scenes.map((scene) => ({ ...scene, brightness: 90 })) };
    expect(diffHouse(house, edited)).toEqual({ kind: "structure" });
  });

  test("asks for the whole house when a light was removed", () => {
    expect(diffHouse(house, { ...house, lights: house.lights.slice(0, 1) })).toEqual({ kind: "structure" });
  });
});
