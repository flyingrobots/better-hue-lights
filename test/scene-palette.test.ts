import { describe, expect, test } from "bun:test";
import { parseHouse } from "../src/house.ts";
import { linearToXy, mirekToCss, sceneColors, xyToCss, xyToLinear } from "../src/scene-palette.ts";

describe("scene palette", () => {
  test("turns a scene's light colors into distinct swatches", () => {
    const colors = sceneColors([
      { x: 0.675, y: 0.322 },
      { x: 0.675, y: 0.322 },
      { mirek: 447 },
    ]);
    expect(colors).toHaveLength(2);
    expect(colors[0]).toBe(xyToCss(0.675, 0.322));
    expect(colors[1]).toBe(mirekToCss(447));
  });

  test("reads scene swatches from the bridge payload", () => {
    const rooms = JSON.stringify({ errors: [], data: [] });
    const lights = JSON.stringify({ errors: [], data: [] });
    const scenes = JSON.stringify({
      errors: [],
      data: [
        {
          id: "scene-shine",
          metadata: { name: "Shine" },
          group: { rid: "room-living", rtype: "room" },
          actions: [
            { action: { on: { on: true }, color: { xy: { x: 0.17, y: 0.7 } } } },
            { action: { on: { on: false } } },
          ],
        },
      ],
    });
    const house = parseHouse(rooms, lights, scenes);
    expect(house.scenes[0]?.colors).toEqual([xyToCss(0.17, 0.7)]);
  });

  test("uses action colors instead of the palette when lights are on", () => {
    const rooms = JSON.stringify({ errors: [], data: [] });
    const lights = JSON.stringify({ errors: [], data: [] });
    const scenes = JSON.stringify({
      errors: [],
      data: [
        {
          id: "scene-resplendent",
          metadata: { name: "Resplendent" },
          group: { rid: "room-living", rtype: "room" },
          actions: [{ action: { on: { on: true }, color: { xy: { x: 0.5, y: 0.4 } } } }],
          palette: {
            color: [
              { color: { xy: { x: 0.17, y: 0.7 } } },
              { color: { xy: { x: 0.16, y: 0.05 } } },
            ],
          },
        },
      ],
    });
    const house = parseHouse(rooms, lights, scenes);
    expect(house.scenes[0]?.colors).toEqual([xyToCss(0.5, 0.4)]);
    expect(house.scenes[0]?.allocation[0]?.percent).toBe(100);
  });

  test("normalizes a converted xy color so the strongest channel is full", () => {
    const css = xyToCss(0.675, 0.322);
    const match = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(css);
    expect(match).not.toBeNull();
    const channels = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
    expect(Math.max(...channels)).toBe(255);
  });

  test.each([[1, 0.2, 0.05], [0.1, 1, 0.3], [0.24, 0.05, 1], [1, 1, 1]])("the xy of linear %p, %p, %p leads back to it at any brightness", (r, g, b) => {
    for (const level of [1, 0.03]) {
      const xy = linearToXy({ r: r * level, g: g * level, b: b * level })!;
      const back = xyToLinear(xy.x, xy.y);
      expect([back.r, back.g, back.b].map((value, index) => Math.abs(value - [r, g, b][index]!) < 0.001)).toEqual([true, true, true]);
    }
  });

  test("black has no xy", () => {
    expect(linearToXy({ r: 0, g: 0, b: 0 })).toBeNull();
  });

  test("reads scene brightness, temperature, and active status", () => {
    const rooms = JSON.stringify({ errors: [], data: [] });
    const lights = JSON.stringify({ errors: [], data: [] });
    const scenes = JSON.stringify({
      errors: [],
      data: [
        {
          id: "scene-night",
          metadata: { name: "Nightlight" },
          group: { rid: "room-living", rtype: "room" },
          status: { active: "static" },
          actions: [
            { action: { on: { on: true }, dimming: { brightness: 9.49 }, color_temperature: { mirek: 370 } } },
            { action: { on: { on: true }, dimming: { brightness: 9.49 } } },
            { action: { on: { on: false }, dimming: { brightness: 80 } } },
          ],
        },
      ],
    });
    const house = parseHouse(rooms, lights, scenes);
    expect(house.scenes[0]?.brightness).toBe(9.49);
    expect(house.scenes[0]?.mirek).toBe(370);
    expect(house.scenes[0]?.active).toBe(true);
    expect(house.scenes[0]?.colors).toEqual([mirekToCss(370)]);
  });
});
