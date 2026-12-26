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
    { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 80, color: false, xy: null, mirek: 280, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "white_ambiance", gamut: null, gamutType: null, effects: [], reachable: true },
    { id: "light-b", name: "Table", roomName: "Kitchen", on: true, brightness: 60, color: true, xy: { x: 0.4, y: 0.3 }, mirek: null, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], reachable: true },
    { id: "light-c", name: "Floor", roomName: "Living room", on: false, brightness: 10, color: true, xy: { x: 0.3, y: 0.3 }, mirek: null, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], reachable: true },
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

  test("rejects an unknown room instead of guessing", () => {
    expect(() => interpretCommand("turn the garage off", house)).toThrow(/garage/i);
  });
});
