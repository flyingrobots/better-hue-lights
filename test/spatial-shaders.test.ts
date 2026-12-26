import { describe, expect, test } from "bun:test";
import { evaluateShader, MAX_SPEED, SPATIAL_SHADERS, timeAt, type Point, type Rgb, type SpatialShader } from "../src/spatial-shaders.ts";

const look = { intensity: 1, seed: 7 };
const FRAME = 0.02;
const grid: Point[] = Array.from({ length: 49 }, (_, index) => ({ x: (index % 7) / 3 - 1, y: Math.floor(index / 7) / 3 - 1 }));
const level = ({ r, g, b }: Rgb): number => Math.max(r, g, b);
const gap = (a: Rgb, b: Rgb): number => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
const range = (count: number, step: number): number[] => Array.from({ length: count }, (_, index) => index * step);

describe("every spatial shader", () => {
  test.each([...SPATIAL_SHADERS])("%s gives the same color for the same place, time, and seed, in any order", (shader) => {
    const samples = grid.flatMap((point) => range(40, 0.37).map((time) => ({ point, time })));
    const forward = samples.map(({ point, time }) => evaluateShader(shader, point, time, look));
    const backward = [...samples].reverse().map(({ point, time }) => evaluateShader(shader, point, time, look));
    expect(backward.reverse()).toEqual(forward);
  });

  test.each([...SPATIAL_SHADERS])("%s stays between 0 and 1, and lights the room", (shader) => {
    const colors = grid.flatMap((point) => range(200, 0.31).map((time) => evaluateShader(shader, point, time, look)));
    const channels = colors.flatMap(({ r, g, b }) => [r, g, b]);
    expect(channels.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(Math.max(...colors.map(level))).toBeGreaterThan(0.6);
  });

  test.each([...SPATIAL_SHADERS])("%s scales with intensity, down to black", (shader) => {
    const full = evaluateShader(shader, { x: 0.3, y: -0.2 }, 4.2, look);
    const half = evaluateShader(shader, { x: 0.3, y: -0.2 }, 4.2, { ...look, intensity: 0.5 });
    expect(half.r).toBeCloseTo(full.r / 2, 10);
    expect(half.b).toBeCloseTo(full.b / 2, 10);
    expect(evaluateShader(shader, { x: 0.3, y: -0.2 }, 4.2, { ...look, intensity: 0 })).toEqual({ r: 0, g: 0, b: 0 });
  });

  // Storm is left out: its sky is nearly even, and its flashes have their own distance test.
  test.each<[SpatialShader]>([["wave"], ["plasma"], ["aurora_spatial"]])("%s shows different colors at different places", (shader) => {
    const differs = range(60, 0.5).filter((time) => gap(evaluateShader(shader, { x: -1, y: -1 }, time, look), evaluateShader(shader, { x: 0.4, y: 0.7 }, time, look)) > 0.05);
    expect(differs.length).toBeGreaterThan(20);
  });
});

describe("wave", () => {
  // Oracle: a travelling wave is f(x - vt), so the same color reaches a lamp further right after distance / v.
  test("carries each color from left to right at half a unit a second", () => {
    for (const time of range(50, 0.43)) {
      const here = evaluateShader("wave", { x: -0.8, y: 0 }, time, look);
      expect(gap(evaluateShader("wave", { x: 0.7, y: 0 }, time + 3, look), here)).toBeLessThan(1e-9);
    }
  });

  test("lamps in line across its path change together", () => {
    expect(evaluateShader("wave", { x: 0.2, y: 1 }, 3.3, look)).toEqual(evaluateShader("wave", { x: 0.2, y: -1 }, 3.3, look));
  });
});

describe("smooth shaders", () => {
  test.each<[SpatialShader, number]>([["wave", 0.1], ["plasma", 0.1], ["aurora_spatial", 0.02]])("%s never jumps between two frames at full speed", (shader, most) => {
    const steps = grid.flatMap((point) => range(3_000, FRAME * MAX_SPEED).map((time) => gap(evaluateShader(shader, point, time, look), evaluateShader(shader, point, time + FRAME * MAX_SPEED, look))));
    expect(Math.max(...steps)).toBeLessThan(most);
    expect(Math.max(...steps)).toBeGreaterThan(0);
  });

  test("the aurora's bands lie across x and drift", () => {
    expect(evaluateShader("aurora_spatial", { x: 0.2, y: 1 }, 9, look)).toEqual(evaluateShader("aurora_spatial", { x: 0.2, y: -1 }, 9, look));
    expect(gap(evaluateShader("aurora_spatial", { x: 0.2, y: 0 }, 0, look), evaluateShader("aurora_spatial", { x: 0.2, y: 0 }, 12, look))).toBeGreaterThan(0.05);
  });
});

describe("storm", () => {
  /** Every sudden rise at one place, as [time, size]. */
  const strikes = (point: Point, seconds: number, seed = 7) =>
    range(seconds / FRAME, FRAME).flatMap((time): Array<[number, number]> => {
      const rise = level(evaluateShader("storm", point, time + FRAME, { intensity: 1, seed })) - level(evaluateShader("storm", point, time, { intensity: 1, seed }));
      return rise > 0.04 ? [[time + FRAME, rise]] : [];
    });
  /** The time and place of the strongest flash in the first two minutes. */
  const strongest = () =>
    grid.flatMap((point) => strikes(point, 120).map(([time]) => ({ point, time, level: level(evaluateShader("storm", point, time, look)) }))).sort((a, b) => b.level - a.level)[0]!;

  test("is deep indigo between flashes", () => {
    const [first] = strikes({ x: 0, y: 0 }, 60);
    const calm = evaluateShader("storm", { x: 0, y: 0 }, first![0] - FRAME * 2, look);
    expect(calm.b).toBeGreaterThan(calm.r * 2);
    expect(calm.r).toBeGreaterThan(calm.g);
    expect(level(calm)).toBeLessThan(0.3);
  });

  test("a flash fades exponentially", () => {
    const { point, time } = strongest();
    // The sky has almost no green, so green is the flash alone. No second stroke lands this late.
    const green = [0.3, 0.4, 0.5].map((after) => evaluateShader("storm", point, time + after, look).g);
    expect(green[0]!).toBeGreaterThan(0.1);
    expect(green[1]! / green[0]!).toBeCloseTo(green[2]! / green[1]!, 1);
    expect(green[1]! / green[0]!).toBeLessThan(0.8);
  });

  test("a flash is weaker the further a lamp is from it", () => {
    const { point, time } = strongest();
    const far = { x: point.x > 0 ? -1 : 1, y: point.y > 0 ? -1 : 1 };
    expect(level(evaluateShader("storm", point, time, look))).toBeGreaterThan(level(evaluateShader("storm", far, time, look)) + 0.3);
  });

  test("strikes at uneven times and places that depend on the seed", () => {
    const times = strikes({ x: 0, y: 0 }, 120).map(([time]) => time);
    const waits = new Set(times.slice(1).map((time, index) => (time - times[index]!).toFixed(1)));
    expect(waits.size).toBeGreaterThan(8);
    expect(strikes({ x: 0, y: 0 }, 120, 8).map(([time]) => time)).not.toEqual(times);
  });

  test("strikes all over the room", () => {
    const brightest = strikes({ x: 0, y: 0 }, 200).map(([time]) => grid.map((point) => ({ point, level: level(evaluateShader("storm", point, time, look)) })).sort((a, b) => b.level - a.level)[0]!.point);
    for (const axis of ["x", "y"] as const) {
      expect(Math.min(...brightest.map((point) => point[axis]))).toBeLessThan(-0.3);
      expect(Math.max(...brightest.map((point) => point[axis]))).toBeGreaterThan(0.3);
    }
  });

  // Oracle: WCAG 2.3.1, no more than three flashes in any one second.
  test("never flashes more than three times in a second, even at full speed", () => {
    for (const seed of range(20, 1)) {
      const times = strikes({ x: 0, y: 0 }, 300, seed).map(([time]) => time / MAX_SPEED);
      expect(times.length).toBeGreaterThan(20);
      expect(times.filter((time, index) => times[index + 3] !== undefined && times[index + 3]! - time <= 1)).toEqual([]);
    }
  });
});

describe("shader clock", () => {
  test("runs at the chosen speed from where it was", () => {
    expect(timeAt({ time: 10, at: 2_000, speed: 1.5 }, 4_000)).toBe(13);
  });
});
