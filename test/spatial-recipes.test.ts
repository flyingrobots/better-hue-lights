import { describe, expect, test } from "bun:test";
import { checkRecipeSafety, evaluatePattern, evaluateRecipe, patternName, type PatternRecipe, type RecipeLayer } from "../src/spatial-recipes.ts";
import { evaluateShader, MAX_SPEED, type Point, type Rgb } from "../src/spatial-shaders.ts";

const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const WHITE: Rgb = { r: 1, g: 1, b: 1 };
const RED: Rgb = { r: 1, g: 0, b: 0 };
const BLUE: Rgb = { r: 0, g: 0, b: 1 };
const EMBER: Rgb = { r: 1, g: 0.3, b: 0.02 };

const look = { intensity: 1, seed: 7 };
const middle: Point = { x: 0, y: 0 };
const range = (count: number, step: number): number[] => Array.from({ length: count }, (_, index) => index * step);
const grid: Point[] = Array.from({ length: 49 }, (_, index) => ({ x: (index % 7) / 3 - 1, y: Math.floor(index / 7) / 3 - 1 }));
const level = ({ r, g, b }: Rgb): number => Math.max(r, g, b);
const gap = (a: Rgb, b: Rgb): number => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));

const recipe = (...layers: RecipeLayer[]): PatternRecipe => ({ id: "test", name: "Test recipe", base: { ...BLACK, level: 0 }, layers });
const drift = (change: Partial<Extract<RecipeLayer, { kind: "drift" }>> = {}): RecipeLayer => ({ kind: "drift", colors: [BLACK, WHITE], angleDeg: 0, wavelength: 2, speed: 0.5, weight: 1, ...change });
const radial = (change: Partial<Extract<RecipeLayer, { kind: "radial" }>> = {}): RecipeLayer => ({ kind: "radial", colors: [BLACK, WHITE], center: middle, speed: 0.5, weight: 1, ...change });
const embers = (change: Partial<Extract<RecipeLayer, { kind: "embers" }>> = {}): RecipeLayer => ({ kind: "embers", color: EMBER, angleDeg: 90, rate: 0.6, size: 0.4, weight: 1, ...change });
const breathe = (change: Partial<Extract<RecipeLayer, { kind: "breathe" }>> = {}): RecipeLayer => ({ kind: "breathe", color: WHITE, periodSec: 4, weight: 1, ...change });

const everyKind: Array<[string, PatternRecipe]> = [
  ["drift", recipe(drift())],
  ["radial", recipe(radial())],
  ["embers", recipe(embers())],
  ["breathe", recipe(breathe())],
  ["all three at once", { ...recipe(drift({ colors: [RED, BLUE, WHITE] }), embers(), breathe()), base: { r: 1, g: 0.5, b: 0.2, level: 1 } }],
];

describe("every recipe", () => {
  test.each(everyKind)("%s gives the same color for the same place, time, and seed, in any order", (_, made) => {
    const samples = grid.flatMap((point) => range(40, 0.37).map((time) => ({ point, time })));
    const forward = samples.map(({ point, time }) => evaluateRecipe(made, point, time, look));
    const backward = [...samples].reverse().map(({ point, time }) => evaluateRecipe(structuredClone(made), point, time, look));
    expect(backward.reverse()).toEqual(forward);
  });

  test.each(everyKind)("%s stays between 0 and 1, and lights the room", (_, made) => {
    const colors = grid.flatMap((point) => range(200, 0.31).map((time) => evaluateRecipe(made, point, time, look)));
    expect(colors.flatMap(({ r, g, b }) => [r, g, b]).every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(Math.max(...colors.map(level))).toBeGreaterThan(0.6);
  });

  test.each(everyKind)("%s scales with intensity, down to black", (_, made) => {
    const full = evaluateRecipe(made, { x: 0.3, y: -0.2 }, 4.2, look);
    expect(evaluateRecipe(made, { x: 0.3, y: -0.2 }, 4.2, { ...look, intensity: 0.5 }).r).toBeCloseTo(full.r / 2, 10);
    expect(evaluateRecipe(made, { x: 0.3, y: -0.2 }, 4.2, { ...look, intensity: 0 })).toEqual(BLACK);
  });

  test("layers that add up to more than full keep their hue", () => {
    const made: PatternRecipe = { ...recipe(breathe({ color: { r: 1, g: 0.5, b: 0 } })), base: { r: 1, g: 0.5, b: 0, level: 1 } };
    const brightest = evaluateRecipe(made, middle, 2, look);
    expect(brightest.r).toBe(1);
    expect(brightest.g).toBeCloseTo(0.5, 10);
  });

  test("a layer of weight 0 adds nothing, and the base shows at its level", () => {
    const made: PatternRecipe = { ...recipe(drift({ weight: 0 })), base: { r: 1, g: 0.5, b: 0, level: 0.4 } };
    expect(gap(evaluateRecipe(made, middle, 3, look), { r: 0.4, g: 0.2, b: 0 })).toBeLessThan(1e-9);
  });
});

describe("drift", () => {
  // Oracle: a travelling wave is f(x - vt), so the same color reaches a lamp further along after distance / v.
  test.each<[number, Point]>([[0, { x: 0.5, y: 0 }], [90, { x: 0, y: 0.5 }], [180, { x: -0.5, y: 0 }], [-90, { x: 0, y: -0.5 }]])("at %d degrees carries each color that way at its speed", (angleDeg, further) => {
    const made = recipe(drift({ angleDeg, colors: [RED, BLUE, WHITE] }));
    for (const time of range(50, 0.43)) expect(gap(evaluateRecipe(made, further, time + 1, look), evaluateRecipe(made, middle, time, look))).toBeLessThan(1e-9);
  });

  test("runs through all its colors once in a wavelength", () => {
    const made = recipe(drift({ colors: [RED, BLUE], wavelength: 2 }));
    expect(gap(evaluateRecipe(made, { x: -1, y: 0 }, 0, look), evaluateRecipe(made, { x: 1, y: 0 }, 0, look))).toBeLessThan(1e-9);
    expect(gap(evaluateRecipe(made, { x: 0, y: 0 }, 0, look), RED)).toBeLessThan(1e-9);
    expect(gap(evaluateRecipe(made, { x: 1, y: 0 }, 0, look), BLUE)).toBeLessThan(1e-9);
  });
});

describe("radial", () => {
  test("is the same all around its center, and moves outward at its speed", () => {
    const made = recipe(radial({ center: { x: 0.2, y: 0 }, colors: [RED, BLUE, WHITE] }));
    for (const time of range(50, 0.43)) {
      const right = evaluateRecipe(made, { x: 0.5, y: 0 }, time, look);
      expect(gap(evaluateRecipe(made, { x: 0.2, y: -0.3 }, time, look), right)).toBeLessThan(1e-9);
      expect(gap(evaluateRecipe(made, { x: 1, y: 0 }, time + 1, look), right)).toBeLessThan(1e-9);
    }
  });
});

describe("embers", () => {
  test("glow at uneven times that depend on the seed", () => {
    const glows = (seed: number): number[] => range(300, 0.2).map((time) => level(evaluateRecipe(recipe(embers()), middle, time, { intensity: 1, seed })));
    expect(glows(7)).not.toEqual(glows(8));
    expect(Math.min(...glows(7))).toBeLessThan(0.05);
    expect(Math.max(...glows(7))).toBeGreaterThan(0.4);
  });

  test("two layers of the same embers do not glow at the same places", () => {
    const one = recipe(embers({ weight: 0.5 }), embers({ weight: 0 }));
    const other = recipe(embers({ weight: 0 }), embers({ weight: 0.5 }));
    expect(range(100, 0.4).some((time) => gap(evaluateRecipe(one, middle, time, look), evaluateRecipe(other, middle, time, look)) > 0.1)).toBe(true);
  });

  test.each<[number, "x" | "y", number]>([[0, "x", 1], [180, "x", -1], [90, "y", 1], [-90, "y", -1]])("at %d degrees drift along %s toward %d", (angleDeg, axis, toward) => {
    const made = recipe(embers({ angleDeg, rate: 0.1 }));
    const fine: Point[] = Array.from({ length: 41 * 41 }, (_, index) => ({ x: ((index % 41) - 20) / 10, y: (Math.floor(index / 41) - 20) / 10 }));
    /** Where the light is, or null when nothing glows. */
    const center = (time: number): number | null => {
      const lit = fine.map((point) => ({ at: point[axis], light: level(evaluateRecipe(made, point, time, look)) }));
      const total = lit.reduce((sum, { light }) => sum + light, 0);
      return total < 5 ? null : lit.reduce((sum, { at, light }) => sum + at * light, 0) / total;
    };
    const steps = range(100, 1).flatMap((time) => {
      const [from, to] = [center(time), center(time + 0.25)];
      return from === null || to === null ? [] : [(to - from) * toward];
    });
    expect(steps.length).toBeGreaterThan(10);
    expect(steps.filter((step) => step > 0).length).toBeGreaterThan(steps.length * 0.8);
  });

  test("a larger size reaches further", () => {
    const lit = (size: number): number => grid.flatMap((point) => range(100, 0.6).map((time) => level(evaluateRecipe(recipe(embers({ size })), point, time, look)))).filter((value) => value > 0.2).length;
    expect(lit(0.8)).toBeGreaterThan(lit(0.2) * 2);
  });
});

describe("breathe", () => {
  test("rises from dark to full and back once in its period, everywhere at once", () => {
    const made = recipe(breathe({ periodSec: 4 }));
    expect([0, 2, 4, 6].map((time) => Math.round(level(evaluateRecipe(made, middle, time, look)) * 1e6) / 1e6)).toEqual([0, 1, 0, 1]);
    expect(evaluateRecipe(made, { x: -1, y: 1 }, 1.3, look)).toEqual(evaluateRecipe(made, middle, 1.3, look));
  });
});

describe("a pattern", () => {
  test("is a built-in shader or a recipe", () => {
    const made = recipe(drift());
    expect(evaluatePattern("plasma", middle, 3, look)).toEqual(evaluateShader("plasma", middle, 3, look));
    expect(evaluatePattern(made, middle, 3, look)).toEqual(evaluateRecipe(made, middle, 3, look));
    expect([patternName("plasma"), patternName(made)]).toEqual(["plasma", "Test recipe"]);
  });
});

describe("the flash limit", () => {
  test.each<[string, PatternRecipe]>([
    ["slow embers", { ...recipe(embers({ rate: 0.4 })), base: { ...EMBER, level: 0.08 } }],
    ["the fastest embers", recipe(embers({ rate: 1.5, size: 1 }))],
    ["a calm drift", recipe(drift({ colors: [RED, BLUE, WHITE] }))],
    ["rings", recipe(radial())],
    ["the fastest breath", recipe(breathe({ periodSec: 2 }))],
    ["a fast drift too faint to be a flash", recipe(drift({ speed: 1.5, wavelength: 0.5, weight: 0.05 }))],
  ])("allows %s", (_, made) => {
    expect(checkRecipeSafety(made)).toEqual({ ok: true });
  });

  // At speed 2 each of these goes through its colors 4 to 6 times a second.
  test.each<[string, PatternRecipe]>([
    ["black and white", recipe(drift({ speed: 1.5, wavelength: 0.5 }))],
    // Between two frames this one changes by 0.05 at most, so a test for single jumps would let it through.
    ["a smooth and shallow strobe", recipe(drift({ speed: 1, wavelength: 0.5, weight: 0.3 }))],
    // Blue carries 7% of the luminance, so a test of luminance alone would let it through.
    ["blue on black", recipe(drift({ colors: [BLACK, BLUE], speed: 1.5, wavelength: 0.5 }))],
    // WCAG counts saturated red by itself.
    ["red against an equally bright green", recipe(drift({ colors: [RED, { r: 0, g: 0.297, b: 0 }], speed: 1.5, wavelength: 0.5 }))],
    ["four colors in a short wave", recipe(drift({ colors: [BLACK, WHITE, BLACK, WHITE], speed: 1, wavelength: 1 }))],
    ["rings of four colors", recipe(radial({ colors: [BLACK, WHITE, BLACK, WHITE], speed: 1.5 }), radial({ colors: [BLACK, WHITE, BLACK, WHITE], speed: 1.5 }))],
  ])("rejects %s", (_, made) => {
    expect(checkRecipeSafety(made)).toMatchObject({ ok: false });
  });

  test("rejects a drift that makes more than three jumps between frames in a second, though it flashes less often", () => {
    expect(checkRecipeSafety(recipe(drift({ speed: 1.3, wavelength: 1 })))).toMatchObject({ ok: false, reason: expect.stringContaining("jumps") });
  });

  test("says how often the recipe flashes, what the limit is, and what to change", () => {
    const checked = checkRecipeSafety(recipe(drift({ speed: 1.5, wavelength: 0.5 })));
    expect(checked.ok ? "" : checked.reason).toMatch(/^“Test recipe” flashes [67] times in a second at full speed, and the limit is 3 \(WCAG 2\.3\.1\)\. Lower a layer's speed or weight, or raise its wavelength\.$/);
  });

  test("allows no random recipe that flashes more than three times in a second", () => {
    const roll = dice(11);
    const verdicts = Array.from({ length: 40 }, () => {
      const made = randomRecipe(roll);
      const allowed = checkRecipeSafety(made).ok;
      if (allowed) {
        // A place and a seed that the check does not look at.
        const point = { x: roll() * 2 - 1, y: roll() * 2 - 1 };
        expect({ made, point, flashes: mostFlashes(made, point, 90_210) <= 3 }).toEqual({ made, point, flashes: true });
      }
      return allowed;
    });
    // Both answers come up often, or the loop above would show nothing.
    expect(verdicts.filter((allowed) => allowed).length).toBeGreaterThan(10);
    expect(verdicts.filter((allowed) => !allowed).length).toBeGreaterThan(5);
  }, 30_000);
});

/** The most flashes in any second of a minute at full speed: pairs of opposing changes of 10% of full, in luminance or in red, by WCAG 2.3.1. */
function mostFlashes(made: PatternRecipe, point: Point, seed: number): number {
  const colors = range(3_600, MAX_SPEED / 60).map((time) => evaluateRecipe(made, point, time, { intensity: 1, seed }));
  const signals = [colors.map(({ r, g, b }) => 0.2126 * r + 0.7152 * g + 0.0722 * b), colors.map(({ r }) => r)];
  return Math.max(...signals.map((values) => {
    const turns: number[] = [];
    let way = 0;
    let extreme = values[0] ?? 0;
    values.forEach((value, frame) => {
      if (way !== 0 && (value - extreme) * way > 0) extreme = value;
      else if (Math.abs(value - extreme) >= 0.1) {
        way = Math.sign(value - extreme);
        extreme = value;
        turns.push(frame);
      }
    });
    const changes = Math.max(0, ...turns.map((from) => turns.filter((frame) => frame >= from && frame < from + 60).length));
    return Math.floor(changes / 2);
  }));
}

/** From 0 up to 1, and the same row of numbers every run. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

function randomRecipe(roll: () => number): PatternRecipe {
  const between = (low: number, high: number): number => low + (high - low) * roll();
  const channel = (): number => (roll() < 0.4 ? Math.round(roll()) : roll());
  const color = (): Rgb => ({ r: channel(), g: channel(), b: channel() });
  const colors = (): Rgb[] => Array.from({ length: 2 + Math.floor(roll() * 3) }, color);
  const layer = (): RecipeLayer => {
    const [kind, weight] = [Math.floor(roll() * 4), between(0.4, 1)];
    if (kind === 0) return drift({ colors: colors(), angleDeg: between(-360, 360), wavelength: between(0.5, 1.5), speed: between(0.5, 1.5), weight });
    if (kind === 1) return radial({ colors: colors(), center: { x: between(-1, 1), y: between(-1, 1) }, speed: between(0.5, 1.5), weight });
    if (kind === 2) return embers({ color: color(), angleDeg: between(-360, 360), rate: between(0.5, 1.5), size: between(0.15, 1), weight });
    return breathe({ color: color(), periodSec: between(2, 20), weight });
  };
  return { ...recipe(...Array.from({ length: 1 + Math.floor(roll() * 3) }, layer)), base: { ...color(), level: roll() } };
}
