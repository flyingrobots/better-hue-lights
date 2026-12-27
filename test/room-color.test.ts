import { describe, expect, test } from "bun:test";
import type { HouseLight } from "../web/src/lib/api.ts";
import { roomColor } from "../web/src/lib/room-color.ts";

function lamp(over: Partial<HouseLight>): HouseLight {
  return {
    id: "light-a",
    name: "Lamp",
    roomName: "Kitchen",
    on: true,
    brightness: 50,
    color: true,
    xy: { x: 0.4, y: 0.4 },
    mirek: null,
    mirekMin: 153,
    mirekMax: 500,
    dimmable: true,
    capabilities: "color",
    gamut: null,
    gamutType: null,
    effects: [],
    activeEffect: null,
    reachable: true,
    ...over,
  };
}

describe("room color", () => {
  test("a room with no color or warmth lamps has no control", () => {
    expect(roomColor([lamp({ color: false, xy: null, mirekMin: null, mirekMax: null })])).toBeNull();
    expect(roomColor([])).toBeNull();
  });

  test("averages the warmth of the lit lamps", () => {
    const state = roomColor([lamp({ mirek: 300 }), lamp({ mirek: 400 }), lamp({ on: false, mirek: 160 })]);
    expect(state?.mirek).toBe(350);
  });

  test("follows the mode most lit lamps are in", () => {
    const blue = { x: 0.16, y: 0.06 };
    const state = roomColor([lamp({ mirek: 300 }), lamp({ xy: blue }), lamp({ xy: blue })]);
    expect(state).toMatchObject({ mirek: null, xy: blue });
  });

  test("reads every lamp when the room is off", () => {
    expect(roomColor([lamp({ on: false, mirek: 370 })])?.mirek).toBe(370);
  });

  test("ignores a lamp that is not answering while another one is", () => {
    expect(roomColor([lamp({ reachable: false, mirek: 160 }), lamp({ mirek: 370 })])?.mirek).toBe(370);
  });

  test("offers only the warmth every lamp can reach", () => {
    expect(roomColor([lamp({}), lamp({ color: false, xy: null, mirek: 300, mirekMin: 200, mirekMax: 454 })])).toMatchObject({
      color: true,
      mirekMin: 200,
      mirekMax: 454,
    });
  });

  test("uses the gamut its color lamps share, and none when they differ", () => {
    const gamut = () => ({ red: { x: 0.675, y: 0.322 }, green: { x: 0.409, y: 0.518 }, blue: { x: 0.167, y: 0.04 } });
    const other = { ...gamut(), red: { x: 0.6915, y: 0.3083 } };
    const white = lamp({ color: false, xy: null });
    expect(roomColor([lamp({ gamut: gamut() }), white, lamp({ gamut: gamut() })])?.gamut).toEqual(gamut());
    expect(roomColor([lamp({ gamut: gamut() }), lamp({ gamut: other })])?.gamut).toBeNull();
    expect(roomColor([lamp({ gamut: gamut() }), lamp({ gamut: null })])?.gamut).toBeNull();
    expect(roomColor([white])?.gamut).toBeNull();
  });
});
