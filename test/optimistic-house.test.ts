import { describe, expect, test } from "bun:test";
import type { House } from "../web/src/lib/api.ts";
import {
  patchLight,
  patchRoomBrightness,
  patchRoomColor,
  patchRoomPower,
  patchRoomRestore,
  patchSpace,
} from "../web/src/lib/optimistic-house.ts";

const house: House = {
  rooms: [
    { id: "room-bath", kind: "room", name: "Bathroom", groupedLightId: "group-bath", lightIds: ["bath-a"] },
    { id: "room-kitchen", kind: "room", name: "Kitchen", groupedLightId: "group-kitchen", lightIds: ["kitchen-a"] },
  ],
  lights: [
    {
      id: "bath-a",
      name: "Bath",
      roomName: "Bathroom",
      on: false,
      brightness: 40,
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
      reachable: true,
    },
    {
      id: "kitchen-a",
      name: "Counter",
      roomName: "Kitchen",
      on: true,
      brightness: 70,
      color: true,
      xy: { x: 0.5, y: 0.4 },
      mirek: 280,
      mirekMin: 153,
      mirekMax: 500,
      dimmable: true,
      capabilities: "color",
      gamut: null,
      gamutType: null,
      effects: [],
      reachable: true,
    },
  ],
  scenes: [],
};

describe("optimistic house", () => {
  test("turning a light off leaves the other light alone", () => {
    const next = patchLight(house, "kitchen-a", { on: false });
    expect(next.lights.find((light) => light.id === "kitchen-a")?.on).toBe(false);
    expect(next.lights.find((light) => light.id === "bath-a")?.on).toBe(false);
    expect(house.lights.find((light) => light.id === "kitchen-a")?.on).toBe(true);
  });

  test("a brightness write above zero turns that light on", () => {
    const next = patchLight(house, "bath-a", { brightness: 35 });
    expect(next.lights.find((light) => light.id === "bath-a")).toMatchObject({ on: true, brightness: 35 });
  });

  test("turning a room off turns off only that room", () => {
    const lit = patchLight(house, "bath-a", { on: true });
    const next = patchRoomPower(lit, "room-kitchen", false);
    expect(next.lights.find((light) => light.id === "kitchen-a")?.on).toBe(false);
    expect(next.lights.find((light) => light.id === "bath-a")?.on).toBe(true);
  });

  test("a room brightness write turns that room on at the chosen level", () => {
    const next = patchRoomBrightness(house, "room-bath", 55);
    expect(next.lights.find((light) => light.id === "bath-a")).toMatchObject({ on: true, brightness: 55 });
    expect(next.lights.find((light) => light.id === "kitchen-a")?.brightness).toBe(70);
  });

  test("restoring a room puts back the saved light state", () => {
    const next = patchRoomRestore(house, [
      { id: "kitchen-a", on: false, brightness: 40, xy: { x: 0.2, y: 0.2 }, mirek: 370, color: true },
    ]);
    expect(next.lights.find((light) => light.id === "kitchen-a")).toMatchObject({
      on: false,
      brightness: 40,
      mirek: 370,
      xy: { x: 0.2, y: 0.2 },
    });
  });

  test("sleep turns the bathroom on at 20 percent and the other lights off", () => {
    const next = patchSpace(house, [{ home: true, on: false }, { roomId: "room-bath", on: true, brightness: 20 }]);
    expect(next.lights.find((light) => light.id === "bath-a")).toMatchObject({ on: true, brightness: 20 });
    expect(next.lights.find((light) => light.id === "kitchen-a")?.on).toBe(false);
  });

  test("awake turns every light on at full brightness and 250 mirek", () => {
    const next = patchSpace(house, [{ home: true, on: true, brightness: 100, mirek: 250 }]);
    expect(next.lights.every((light) => light.on && light.brightness === 100 && light.mirek === 250)).toBe(true);
  });

  test("all off turns every light off", () => {
    expect(patchSpace(house, [{ home: true, on: false }]).lights.every((light) => !light.on)).toBe(true);
  });

  test("a space leaves the rooms it does not name alone", () => {
    const next = patchSpace(house, [{ roomId: "room-bath", on: true, brightness: 20 }]);
    expect(next.lights.find((light) => light.id === "kitchen-a")).toEqual(house.lights[1]);
  });

  test("a color write takes a lamp out of white mode", () => {
    const next = patchLight(house, "kitchen-a", { xy: { x: 0.2, y: 0.1 } });
    expect(next.lights.find((light) => light.id === "kitchen-a")).toMatchObject({ mirek: null, xy: { x: 0.2, y: 0.1 } });
  });

  test("a room color reaches the color lamps and leaves the dark ones off", () => {
    const next = patchRoomColor(house, "room-bath", { xy: { x: 0.2, y: 0.1 } });
    expect(next.lights.find((light) => light.id === "bath-a")).toMatchObject({ on: false, mirek: null, xy: { x: 0.2, y: 0.1 } });
    expect(next.lights.find((light) => light.id === "kitchen-a")).toEqual(house.lights[1]);
  });

  test("a room color skips a lamp that only does white", () => {
    const white: House = { ...house, lights: house.lights.map((light) => ({ ...light, color: false, xy: null })) };
    expect(patchRoomColor(white, "room-kitchen", { xy: { x: 0.2, y: 0.1 } })).toEqual(white);
  });

  test("a room warmth is held to what each lamp can reach", () => {
    const narrow: House = { ...house, lights: house.lights.map((light) => ({ ...light, mirekMax: 454 })) };
    const next = patchRoomColor(narrow, "room-bath", { mirek: 500, on: true });
    expect(next.lights.find((light) => light.id === "bath-a")).toMatchObject({ on: true, mirek: 454 });
  });
});
