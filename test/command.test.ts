import { describe, expect, test } from "bun:test";
import { interpretCommand } from "../src/command.ts";
import type { House } from "../src/house.ts";

const house: House = {
  homeGroupedLightId: null,
  rooms: [
    { id: "room-kitchen", kind: "room", name: "Kitchen", groupedLightId: "group-kitchen", lightIds: ["light-a", "light-b"] },
    { id: "room-living", kind: "room", name: "Living room", groupedLightId: "group-living", lightIds: ["light-c"] },
  ],
  lights: [
    { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 80, color: false, xy: null, mirek: 280, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "white_ambiance", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true },
    { id: "light-b", name: "Table", roomName: "Kitchen", on: true, brightness: 60, color: true, xy: { x: 0.4, y: 0.3 }, mirek: null, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true },
    { id: "light-c", name: "Floor", roomName: "Living room", on: false, brightness: 10, color: true, xy: { x: 0.3, y: 0.3 }, mirek: null, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true },
  ],
  scenes: [
    { id: "scene-relax", name: "Relax", roomId: "room-living", roomName: "Living room", colors: [], allocation: [], brightness: 40, mirek: null, active: false, hasPalette: false, dynamic: false },
    { id: "scene-energize", name: "Energize", roomId: "room-kitchen", roomName: "Kitchen", colors: [], allocation: [], brightness: 100, mirek: 156, active: false, hasPalette: false, dynamic: false },
  ],
};

describe("typed and spoken commands", () => {
  test("turns a named room off", () => {
    expect(interpretCommand("turn the kitchen off", house)).toEqual({
      kind: "set_room",
      room: "Kitchen",
      on: false,
    });
  });

  test("sets room brightness from a spoken percentage", () => {
    expect(interpretCommand("set the living room to 40 percent", house)).toEqual({
      kind: "set_room",
      room: "Living room",
      brightness: 40,
    });
  });

  test("recalls a scene in its room", () => {
    expect(interpretCommand("play relax in the living room", house)).toEqual({
      kind: "recall_scene",
      scene: "Relax",
      room: "Living room",
    });
  });

  test("starts a named animation in a room", () => {
    expect(interpretCommand("animate the kitchen with breathe", house)).toEqual({
      kind: "animate_room",
      room: "Kitchen",
      animation: "breathe",
    });
  });

  test("stops the running animation", () => {
    expect(interpretCommand("stop the animation", house)).toEqual({ kind: "stop_animation" });
  });

  describe("with zones", () => {
    const zone = (id: string, name: string) => ({ id, kind: "zone" as const, name, groupedLightId: `group-${id}`, lightIds: ["light-a", "light-c"] });
    const scene = (id: string, name: string, roomId: string, roomName: string) => ({ ...house.scenes[0]!, id, name, roomId, roomName });
    const zoned: House = {
      ...house,
      rooms: [...house.rooms, zone("zone-work", "Work"), zone("zone-both", "Living room + Kitchen")],
      scenes: [scene("zone-relax", "Relax", "zone-work", "Work"), ...house.scenes, scene("zone-day", "Workday", "zone-both", "Living room + Kitchen")],
    };

    test.each([
      ["turn work off", { kind: "set_room", room: "Work", on: false }],
      ["turn the living room + kitchen off", { kind: "set_room", room: "Living room + Kitchen", on: false }],
      ["turn the kitchen off", { kind: "set_room", room: "Kitchen", on: false }],
      ["play relax in work", { kind: "recall_scene", scene: "Relax", room: "Work" }],
      ["play relax", { kind: "recall_scene", scene: "Relax", room: "Living room" }],
      ["play workday", { kind: "recall_scene", scene: "Workday", room: "Living room + Kitchen" }],
      ["list the zones", { kind: "describe_house" }],
    ])("%s", (text, command) => {
      expect(interpretCommand(text, zoned)).toEqual(command as ReturnType<typeof interpretCommand>);
    });
  });

  describe("with a time to fade over", () => {
    const MINUTE = 60_000;
    const relax = { kind: "recall_scene", scene: "Relax", room: "Living room" } as const;
    const dim = { kind: "set_room", room: "Kitchen", brightness: 20 } as const;
    const named: House = { ...house, scenes: [...house.scenes, { ...house.scenes[0]!, id: "scene-wake", name: "Wake in 30 minutes" }] };

    test.each<[string, ReturnType<typeof interpretCommand>]>([
      ["fade the living room to Relax over 30 minutes", { ...relax, durationMs: 30 * MINUTE }],
      ["play relax in the living room over 15m", { ...relax, durationMs: 15 * MINUTE }],
      ["play relax in 5 seconds", { ...relax, durationMs: 5_000 }],
      ["play relax for 2 minutes", { ...relax, durationMs: 2 * MINUTE }],
      ["set the kitchen to 20 percent over 90 secs", { ...dim, durationMs: 90_000 }],
      ["set the kitchen to 20% over 1.5 minutes.", { ...dim, durationMs: 90_000 }],
      ["fade the kitchen to 20, over the next 10 min!", { ...dim, durationMs: 10 * MINUTE }],
      ["dim the kitchen to 20 over 1 hour", { ...dim, durationMs: 60 * MINUTE }],
      ["dim the kitchen to 20 over an hour", { ...dim, durationMs: 60 * MINUTE }],
      ["dim the kitchen to 20 over half an hour", { ...dim, durationMs: 30 * MINUTE }],
      ["dim the kitchen to 20 over twenty minutes", { ...dim, durationMs: 20 * MINUTE }],
      ["dim the kitchen over 30 minutes to 20", { ...dim, durationMs: 30 * MINUTE }],
      ["over 30 minutes, dim the kitchen to 20", { ...dim, durationMs: 30 * MINUTE }],
      ["turn the kitchen off over 100 minutes", { kind: "set_room", room: "Kitchen", on: false, durationMs: 6_000_000 }],
      ["turn the kitchen off in 0 seconds", { kind: "set_room", room: "Kitchen", on: false, durationMs: 0 }],
      ["fade the kitchen to 20", dim],
      ["play wake in 30 minutes", { kind: "recall_scene", scene: "Wake in 30 minutes", room: "Living room" }],
      ["play wake in 30 minutes over 10 minutes", { kind: "recall_scene", scene: "Wake in 30 minutes", room: "Living room", durationMs: 10 * MINUTE }],
    ])("%s", (text, command) => {
      expect(interpretCommand(text, named)).toEqual(command);
    });

    test("a time is not a brightness", () => {
      expect(() => interpretCommand("dim the kitchen over 30 minutes", house)).toThrow("could not tell what to do with: dim the kitchen over 30 minutes");
    });

    test.each([
      ["more than the bridge can do", "turn the kitchen off over 101 minutes", "a fade can last at most 100 minutes"],
      ["two times", "dim the kitchen to 20 for 5 minutes over 10 minutes", "name one time to fade over"],
    ])("refuses %s", (_name, text, message) => {
      expect(() => interpretCommand(text, house)).toThrow(message);
    });
  });

  test("rejects an unknown room instead of guessing", () => {
    expect(() => interpretCommand("turn the garage off", house)).toThrow(/garage/i);
  });
});
