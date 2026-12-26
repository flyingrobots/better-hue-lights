import { describe, expect, test } from "bun:test";
import { parseHouse } from "../src/house.ts";
import { allocateSceneColors } from "../src/scene-allocation.ts";
import { xyToCss } from "../src/scene-palette.ts";

describe("scene allocation", () => {
  test("weights clustered action colors by active brightness and sums to 100", () => {
    const allocation = allocateSceneColors({
      actions: [
        { on: true, brightness: 80, xy: { x: 0.675, y: 0.322 } },
        { on: true, brightness: 40, xy: { x: 0.675, y: 0.322 } },
        { on: true, brightness: 40, xy: { x: 0.17, y: 0.7 } },
        { on: false, brightness: 100, xy: { x: 0.16, y: 0.05 } },
      ],
      palette: [],
    });
    expect(allocation.map((entry) => entry.percent).reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(allocation[0]?.lights).toBe(2);
    expect(allocation[0]?.percent).toBe(75);
    expect(allocation[0]?.css).toBe(xyToCss(0.675, 0.322));
    expect(allocation[1]?.percent).toBe(25);
    expect(allocation).toHaveLength(2);
  });

  test("still names the room colors when every active light is at zero brightness", () => {
    const allocation = allocateSceneColors({
      actions: [
        { on: true, brightness: 0, xy: { x: 0.561, y: 0.4042 } },
        { on: true, brightness: 0, xy: { x: 0.561, y: 0.4042 } },
        { on: true, brightness: 0, xy: { x: 0.561, y: 0.4042 } },
      ],
      palette: [{ x: 0.561, y: 0.4042 }],
    });
    expect(allocation).toHaveLength(1);
    expect(allocation[0]?.percent).toBe(100);
    expect(allocation[0]?.lights).toBe(3);
    expect(allocation[0]?.css).toBe(xyToCss(0.561, 0.4042));
  });

  test("splits palette colors equally when a scene has no light actions", () => {
    const allocation = allocateSceneColors({
      actions: [],
      palette: [
        { x: 0.675, y: 0.322 },
        { x: 0.17, y: 0.7 },
      ],
    });
    expect(allocation.map((entry) => entry.percent)).toEqual([50, 50]);
  });

  test("reads the allocation from the house scene payload", () => {
    const rooms = JSON.stringify({ errors: [], data: [] });
    const lights = JSON.stringify({ errors: [], data: [] });
    const scenes = JSON.stringify({
      errors: [],
      data: [
        {
          id: "scene-split",
          metadata: { name: "Split" },
          group: { rid: "room-living", rtype: "room" },
          actions: [
            { action: { on: { on: true }, dimming: { brightness: 60 }, color: { xy: { x: 0.5, y: 0.4 } } } },
            { action: { on: { on: true }, dimming: { brightness: 40 }, color_temperature: { mirek: 156 } } },
          ],
        },
      ],
    });
    const house = parseHouse(rooms, lights, scenes);
    expect(house.scenes[0]?.allocation.map((entry) => entry.percent)).toEqual([60, 40]);
    expect(house.scenes[0]?.allocation[1]?.kelvin).toBe(Math.round(1_000_000 / 156));
  });
});
