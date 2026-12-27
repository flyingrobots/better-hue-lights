import { describe, expect, test } from "bun:test";
import { fitsRoom, parseRoomRestoreMap, rememberRoomOff, takeRoomOn } from "../web/src/lib/room-power.ts";

const lights = [{ id: "light-a", on: true, brightness: 40, xy: { x: 0.4, y: 0.3 }, mirek: null, color: true, activeEffect: "candle" }];

describe("room power restore", () => {
  test("stores the room lights when the room is turned off", () => {
    const next = rememberRoomOff({}, "room-living", lights);
    expect(next["room-living"]).toEqual(lights);
  });

  test("returns the saved lights and clears them when the room turns back on", () => {
    const saved = rememberRoomOff({}, "room-living", lights);
    const taken = takeRoomOn(saved, "room-living");
    expect(taken.lights).toEqual(lights);
    expect(taken.next["room-living"]).toBeUndefined();
  });

  test("turns the room on normally when no snapshot exists", () => {
    expect(takeRoomOn({}, "room-living").lights).toBeNull();
  });

  test("a snapshot fits only the exact lamps it was taken from", () => {
    expect(fitsRoom(lights, ["light-a"])).toBe(true);
    expect(fitsRoom(lights, ["light-a", "light-b"])).toBe(false);
    expect(fitsRoom(lights, ["light-b"])).toBe(false);
  });

  test("reads back what it stored, also from before lamps had effects", () => {
    const [{ activeEffect, ...older }] = lights as [(typeof lights)[0]];
    expect(activeEffect).toBe("candle");
    for (const stored of [lights, [older]]) expect(parseRoomRestoreMap(JSON.stringify({ "room-living": stored }))).toEqual({ "room-living": stored });
    expect(parseRoomRestoreMap(JSON.stringify({ "room-living": [{ ...older, activeEffect: 3 }] }))).toEqual({});
  });

  test("ignores a stored snapshot that is not a room light map", () => {
    expect(parseRoomRestoreMap("{")).toEqual({});
    expect(parseRoomRestoreMap(JSON.stringify({ "room-living": [{ id: "light-a" }] }))).toEqual({});
  });
});
