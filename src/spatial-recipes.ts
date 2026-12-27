import type { EmbersLayer, PatternRecipe, RecipeLayer } from "./generated/recipe.types.ts";
import { evaluateShader, gradient, MAX_SPEED, random, scale, swing, type Point, type Rgb, type ShaderLook, type SpatialShader } from "./spatial-shaders.ts";

/*
 * Light patterns as data: a base color with up to three moving layers. Like the built-in shaders, a recipe is a function
 * of a place, a time, and a seed, with no memory. The page bundles this file, so it imports nothing but the shaders.
 * spec/recipe.graphql says what a recipe looks like.
 */

export type { PatternRecipe, RecipeLayer };

/** What can move across a room: a shader of our own, or a recipe. */
export type Pattern = SpatialShader | PatternRecipe;

export type RecipeSafety = { ok: true } | { ok: false; reason: string };

/** The distance from one ring to the next of the same color. The room is 2 across. */
const RING_LENGTH = 2;

const EMBER_LIFE = 4;
const EMBER_TRAVEL = 1.4;

export function evaluatePattern(pattern: Pattern, point: Point, time: number, look: ShaderLook): Rgb {
  return typeof pattern === "string" ? evaluateShader(pattern, point, time, look) : evaluateRecipe(pattern, point, time, look);
}

export function patternName(pattern: Pattern): string {
  return typeof pattern === "string" ? pattern : pattern.name;
}

/** The layers add up on top of the base. Where that is more than a lamp can give, all three colors shrink alike, so the hue holds. */
export function evaluateRecipe({ base, layers }: PatternRecipe, point: Point, time: number, { intensity, seed }: ShaderLook): Rgb {
  const sum = scale(base, base.level);
  layers.forEach((layer, index) => {
    const light = shade(layer, index, point, time, seed);
    sum.r += light.r * layer.weight;
    sum.g += light.g * layer.weight;
    sum.b += light.b * layer.weight;
  });
  const peak = Math.max(1, sum.r, sum.g, sum.b);
  const lit = (value: number): number => Math.max(0, value / peak) * intensity;
  return { r: lit(sum.r), g: lit(sum.g), b: lit(sum.b) };
}

function shade(layer: RecipeLayer, index: number, point: Point, time: number, seed: number): Rgb {
  switch (layer.kind) {
    case "drift":
      return gradient(layer.colors, (along(point, layer.angleDeg) - layer.speed * time) / layer.wavelength);
    case "radial":
      return gradient(layer.colors, (Math.hypot(point.x - layer.center.x, point.y - layer.center.y) - layer.speed * time) / RING_LENGTH);
    case "embers":
      return scale(layer.color, glow(layer, index, point, time, seed));
    case "breathe":
      return scale(layer.color, swing((time / layer.periodSec) * 2 * Math.PI - Math.PI / 2));
    default: {
      const exhaustive: never = layer;
      throw new Error(`unknown layer ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** How far a place lies in a direction: 0 degrees is right, and 90 is toward the front of the room. */
function along({ x, y }: Point, angleDeg: number): number {
  const angle = (angleDeg / 180) * Math.PI;
  return x * Math.cos(angle) + y * Math.sin(angle);
}

/** One ember is born in each slot of time. Its place and its moment come from the slot, so nothing has to be remembered. */
function glow({ angleDeg, rate, size }: EmbersLayer, index: number, point: Point, time: number, seed: number): number {
  let light = 0;
  for (let slot = Math.floor((time - EMBER_LIFE) * rate) - 1; slot <= time * rate; slot += 1) {
    const roll = (salt: number): number => random(seed, slot, index * 3 + salt);
    const age = (time - (slot + roll(0)) / rate) / EMBER_LIFE;
    if (age <= 0 || age >= 1) continue;
    // Halfway through its life an ember is at its place in the room, and brightest.
    const from = { x: point.x - (roll(1) * 2 - 1), y: point.y - (roll(2) * 2 - 1) };
    const ahead = (age - 0.5) * EMBER_TRAVEL;
    const distance = from.x ** 2 + from.y ** 2 - 2 * ahead * along(from, angleDeg) + ahead ** 2;
    light += Math.sin(age * Math.PI) ** 2 * Math.exp(-distance / size ** 2);
  }
  return Math.min(1, light);
}

const FRAMES_PER_SECOND = 50;
const CHECKED_SECONDS = 30;
const MOST_FLASHES = 3;
/** Below the 10% that WCAG 2.3.1 counts, to be on the safe side. */
const FLASH_RISE = 0.08;
/** Embers glow somewhere else with each seed. */
const CHECKED_SEEDS = [1, 2, 3];
const CHECKED_POINTS: Point[] = Array.from({ length: 25 }, (_, index) => ({ x: (index % 5) / 2 - 1, y: Math.floor(index / 5) / 2 - 1 }));

/** Rejects a recipe that could flash more than three times in a second at the highest speed and full intensity. */
export function checkRecipeSafety(recipe: PatternRecipe): RecipeSafety {
  const worst = { flashes: 0, jumps: 0 };
  for (const seed of recipe.layers.some((layer) => layer.kind === "embers") ? CHECKED_SEEDS : CHECKED_SEEDS.slice(0, 1)) {
    for (const point of CHECKED_POINTS) {
      const signals = signalsAt(recipe, point, seed);
      worst.flashes = Math.max(worst.flashes, ...signals.map((signal) => mostInASecond(risesOf(signal))));
      worst.jumps = Math.max(worst.jumps, mostInASecond(jumpsOf(signals[0])));
    }
  }
  const advice = "Lower a layer's speed or weight, or raise its wavelength.";
  if (worst.flashes > MOST_FLASHES) {
    return { ok: false, reason: `“${recipe.name}” flashes ${worst.flashes} times in a second at full speed, and the limit is ${MOST_FLASHES} (WCAG 2.3.1). ${advice}` };
  }
  if (worst.jumps > MOST_FLASHES) {
    return { ok: false, reason: `“${recipe.name}” makes ${worst.jumps} sudden jumps in brightness in a second at full speed, and the limit is ${MOST_FLASHES}. ${advice}` };
  }
  return { ok: true };
}

type Signals = [luminance: number[], ...others: number[][]];

/** Luminance hides a strobe in blue, and WCAG counts red by itself, so each color is watched too. */
function signalsAt(recipe: PatternRecipe, point: Point, seed: number): Signals {
  const colors = Array.from({ length: CHECKED_SECONDS * FRAMES_PER_SECOND }, (_, frame) => evaluateRecipe(recipe, point, (frame / FRAMES_PER_SECOND) * MAX_SPEED, { intensity: 1, seed }));
  return [
    colors.map(({ r, g, b }) => 0.2126 * r + 0.7152 * g + 0.0722 * b),
    colors.map(({ r, g, b }) => Math.max(r, g, b)),
    colors.map(({ r }) => r),
    colors.map(({ g }) => g),
    colors.map(({ b }) => b),
  ];
}

/** The frames where a signal has climbed a whole flash from its last low. A smooth strobe never jumps between two frames, but it does climb. */
function risesOf(signal: readonly number[]): number[] {
  const frames: number[] = [];
  let low = Infinity;
  let high = -Infinity;
  let rising = false;
  signal.forEach((value, frame) => {
    if (rising) {
      high = Math.max(high, value);
      if (high - value <= FLASH_RISE) return;
      rising = false;
      low = value;
      return;
    }
    low = Math.min(low, value);
    if (value - low <= FLASH_RISE) return;
    rising = true;
    high = value;
    frames.push(frame);
  });
  return frames;
}

function jumpsOf(signal: readonly number[]): number[] {
  return signal.flatMap((value, frame) => (Math.abs(value - (signal[frame - 1] ?? value)) > FLASH_RISE ? [frame] : []));
}

/** The most of these frames that fall within one second, both ends included. */
function mostInASecond(frames: readonly number[]): number {
  let most = 0;
  let from = 0;
  frames.forEach((frame, index) => {
    while (frame - (frames[from] ?? frame) > FRAMES_PER_SECOND) from += 1;
    most = Math.max(most, index - from + 1);
  });
  return most;
}
