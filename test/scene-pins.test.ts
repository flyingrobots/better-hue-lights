import { describe, expect, test } from "bun:test";
import { filterScenes, parseScenePins, pinnedFirst, togglePin } from "../web/src/lib/scene-pins.ts";

const scenes = [
  { id: "relax", name: "Relax" },
  { id: "nightlight", name: "Nightlight" },
  { id: "sleepy", name: "Sleepy" },
  { id: "tropical", name: "Tropical twilight" },
];
const ids = (list: ReadonlyArray<{ id: string }>) => list.map((scene) => scene.id);

describe("pinning a scene", () => {
  test("pins it in its own room only", () => {
    expect(togglePin({ bedroom: ["sleepy"] }, "living", "relax")).toEqual({ bedroom: ["sleepy"], living: ["relax"] });
  });

  test("unpins it when it is already pinned", () => {
    expect(togglePin({ living: ["relax", "sleepy"] }, "living", "relax")).toEqual({ living: ["sleepy"] });
  });

  test("forgets a room with no pins left", () => {
    expect(togglePin({ living: ["relax"] }, "living", "relax")).toEqual({});
  });

  test("leaves the pins it was given unchanged", () => {
    const pins = { living: ["relax"] };
    togglePin(pins, "living", "sleepy");
    expect(pins).toEqual({ living: ["relax"] });
  });
});

describe("ordering scenes", () => {
  test("puts pinned scenes first and keeps the room's order in both groups", () => {
    expect(ids(pinnedFirst(scenes, ["tropical", "nightlight"]))).toEqual(["nightlight", "tropical", "relax", "sleepy"]);
  });

  test("ignores a pin whose scene is gone", () => {
    expect(ids(pinnedFirst(scenes, ["deleted"]))).toEqual(["relax", "nightlight", "sleepy", "tropical"]);
  });
});

describe("filtering scenes", () => {
  test("matches part of the name in any case, ignoring spaces around it", () => {
    expect(ids(filterScenes(scenes, { query: "  LIGHT ", pinnedOnly: false, pins: [] }))).toEqual(["nightlight", "tropical"]);
  });

  test("shows everything for an empty filter", () => {
    expect(filterScenes(scenes, { query: " ", pinnedOnly: false, pins: [] })).toHaveLength(4);
  });

  test("combines pinned only with the name", () => {
    expect(ids(filterScenes(scenes, { query: "light", pinnedOnly: true, pins: ["relax", "tropical"] }))).toEqual(["tropical"]);
  });
});

describe("reading stored pins", () => {
  test("reads back what was stored", () => {
    const pins = { living: ["relax", "sleepy"] };
    expect(parseScenePins(JSON.stringify(pins))).toEqual(pins);
  });

  test("starts empty when nothing usable is stored", () => {
    for (const raw of [null, "", "{", "null", "[]", '"relax"']) expect(parseScenePins(raw)).toEqual({});
  });

  test("drops a damaged room and keeps the others", () => {
    expect(parseScenePins(JSON.stringify({ living: ["relax"], bedroom: [1], kitchen: "sleepy" }))).toEqual({ living: ["relax"] });
  });
});
