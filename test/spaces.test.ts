import { describe, expect, test } from "bun:test";
import type { House, HouseLight, SpaceAction } from "../web/src/lib/api.ts";
import { matchesHouse } from "../src/space-match.ts";
import { spaceActions, spaceRows } from "../web/src/lib/spaces.ts";

function lamp(id: string, over: Partial<HouseLight> = {}): HouseLight {
  return { id, name: id, roomName: null, on: true, brightness: 50, color: true, xy: { x: 0.46, y: 0.41 }, mirek: 370, mirekMin: 153, mirekMax: 454, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true, ...over };
}

function houseOf(bath: Partial<HouseLight>, kitchen: Partial<HouseLight>): House {
  return {
    rooms: [
      { id: "bath", kind: "room", name: "Bathroom", groupedLightId: "g1", lightIds: ["b"] },
      { id: "kitchen", kind: "room", name: "Kitchen", groupedLightId: "g2", lightIds: ["k"] },
    ],
    lights: [lamp("b", bath), lamp("k", kitchen)],
    scenes: [],
  };
}

const sleep: SpaceAction[] = [{ home: true, on: false }, { roomId: "bath", on: true, brightness: 20 }];

describe("which space the house is in", () => {
  test("matches when every named room agrees, allowing for the bridge's rounding", () => {
    expect(matchesHouse(sleep, houseOf({ brightness: 19.76 }, { on: false }))).toBe(true);
    expect(matchesHouse(sleep, houseOf({ brightness: 25 }, { on: false }))).toBe(false);
    expect(matchesHouse(sleep, houseOf({ brightness: 20 }, { on: true }))).toBe(false);
  });

  test("ignores rooms the space does not name", () => {
    expect(matchesHouse([{ roomId: "bath", on: true, brightness: 50 }], houseOf({}, { on: false }))).toBe(true);
  });

  test("tells two colors apart, and a color from white", () => {
    const red: SpaceAction[] = [{ roomId: "bath", on: true, xy: { x: 0.68, y: 0.31 } }];
    expect(matchesHouse(red, houseOf({ mirek: null, xy: { x: 0.675, y: 0.312 } }, {}))).toBe(true);
    expect(matchesHouse(red, houseOf({ mirek: null, xy: { x: 0.2, y: 0.1 } }, {}))).toBe(false);
    expect(matchesHouse([{ roomId: "bath", on: true, mirek: 370 }], houseOf({ mirek: null }, {}))).toBe(false);
  });

  test("holds warmth to what the lamp can reach", () => {
    expect(matchesHouse([{ home: true, on: true, mirek: 500 }], houseOf({ mirek: 454 }, { mirek: 454 }))).toBe(true);
  });

  test("a space whose rooms are all gone matches nothing", () => {
    expect(matchesHouse([{ roomId: "gone", on: false }], houseOf({}, {}))).toBe(false);
  });
});

describe("editing a space", () => {
  const rooms = houseOf({}, {}).rooms;

  test("shows every room with what the space does to it", () => {
    expect(spaceRows(sleep, rooms).map((row) => [row.name, row.power, row.brightness])).toEqual([["Bathroom", "on", 20], ["Kitchen", "off", 50]]);
    expect(spaceRows([{ roomId: "bath", on: false }], rooms).map((row) => row.power)).toEqual(["off", "leave"]);
  });

  test("an unchanged space saves as it was", () => {
    expect(spaceActions(spaceRows(sleep, rooms), sleep)).toEqual(sleep);
  });

  test("moving Sleep to another room keeps the rest of the house off", () => {
    const rows = spaceRows(sleep, rooms);
    rows[0]!.power = "off";
    rows[1]!.power = "on";
    rows[1]!.brightness = 10;
    expect(spaceActions(rows, sleep)).toEqual([{ home: true, on: false }, { roomId: "kitchen", on: true, brightness: 10 }]);
  });

  test("leaving a room alone names the others one by one", () => {
    const rows = spaceRows(sleep, rooms);
    rows[1]!.power = "leave";
    expect(spaceActions(rows, sleep)).toEqual([{ roomId: "bath", on: true, brightness: 20 }]);
  });

  test("keeps a room's color when its brightness changes", () => {
    const actions: SpaceAction[] = [{ roomId: "bath", on: true, brightness: 40, xy: { x: 0.6, y: 0.3 } }];
    const rows = spaceRows(actions, rooms);
    rows[0]!.brightness = 70;
    expect(spaceActions(rows, actions)).toEqual([{ roomId: "bath", on: true, brightness: 70, xy: { x: 0.6, y: 0.3 } }]);
  });
});

test("zones play no part in a space", () => {
  const plain = houseOf({ brightness: 20 }, { on: false });
  const zoned: House = { ...plain, rooms: [{ id: "all", kind: "zone", name: "Apartment", groupedLightId: "g3", lightIds: ["b", "k"] }, ...plain.rooms] };
  expect(matchesHouse(sleep, zoned)).toBe(true);
  expect(spaceRows(sleep, zoned.rooms).map((row) => row.name)).toEqual(["Bathroom", "Kitchen"]);
});
