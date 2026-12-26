import { expect, test } from "bun:test";
import type { HouseRoom } from "../web/src/lib/api.ts";
import { writeReaches } from "../web/src/lib/lamp-overlap.ts";

const room = (id: string, kind: HouseRoom["kind"], lightIds: string[]): HouseRoom => ({ id, kind, name: id, groupedLightId: null, lightIds });
const kitchen = room("kitchen", "room", ["a", "b"]), bath = room("bath", "room", ["c"]), work = room("work", "zone", ["b", "d"]);
const rooms = [kitchen, bath, work];

test("a write to a zone keeps the rooms it shares lamps with busy, and the other way round", () => {
  expect(writeReaches("room:work", kitchen.lightIds, rooms)).toBe(true);
  expect(writeReaches("room:kitchen", work.lightIds, rooms)).toBe(true);
  expect(writeReaches("room:work", bath.lightIds, rooms)).toBe(false);
});

test("a write to one lamp reaches every room and zone that holds it", () => {
  expect([kitchen, bath, work].map((each) => writeReaches("light:b", each.lightIds, rooms))).toEqual([true, false, true]);
});

test("a room that is gone reaches nothing", () => {
  expect(writeReaches("room:gone", kitchen.lightIds, rooms)).toBe(false);
});
