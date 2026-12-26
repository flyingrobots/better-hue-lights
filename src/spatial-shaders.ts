/**
 * Light patterns that move across a room. Each one is a function of a place, a time, and a seed, with no memory, so the
 * server and the page draw the same picture. This file imports nothing, because the page bundles it too.
 */
export const SPATIAL_SHADERS = ["wave", "plasma", "storm", "aurora_spatial"] as const;
export type SpatialShader = (typeof SPATIAL_SHADERS)[number];

export const MIN_SPEED = 0.25;
/** Storm counts on this limit to stay at three flashes a second or fewer. */
export const MAX_SPEED = 2;

/** From -1 to 1 on both axes: x from left to right, y from the back of the room to the front. */
export type Point = { x: number; y: number };

/** From 0 to 1. The mix sets the hue, and the largest of the three is the brightness. */
export type Rgb = { r: number; g: number; b: number };

export type ShaderLook = { intensity: number; seed: number };

/** `time` in seconds was the shader's time when the wall clock read `at` in milliseconds. */
export type ShaderClock = { time: number; at: number; speed: number };

const BLUE: Rgb = { r: 0.02, g: 0.1, b: 1 };
const CYAN: Rgb = { r: 0, g: 0.75, b: 0.85 };
const MAGENTA: Rgb = { r: 0.95, g: 0.04, b: 0.6 };
const AMBER: Rgb = { r: 1, g: 0.36, b: 0.02 };
const VIOLET: Rgb = { r: 0.45, g: 0.05, b: 1 };
const ROSE: Rgb = { r: 1, g: 0.08, b: 0.25 };
const TEAL: Rgb = { r: 0, g: 0.75, b: 0.55 };
const GREEN: Rgb = { r: 0.05, g: 1, b: 0.3 };
const INDIGO: Rgb = { r: 0.24, g: 0.05, b: 1 };
const LIGHTNING: Rgb = { r: 0.8, g: 0.88, b: 1 };

const WAVE_COLORS = [BLUE, CYAN, MAGENTA, AMBER];
const WAVE_LENGTH = 2;
const WAVE_UNITS_PER_SECOND = 0.5;

/** One strike at most starts in each slot, in its first second. */
const STRIKE_SLOT = 3;
const STRIKE_CHANCE = 0.8;
const STRIKE_FADE = 0.2;
const STRIKE_REACH = 0.6;

export function timeAt(clock: ShaderClock, now: number): number {
  return clock.time + ((now - clock.at) / 1000) * clock.speed;
}

export function evaluateShader(shader: SpatialShader, point: Point, time: number, { intensity, seed }: ShaderLook): Rgb {
  return scale(shade(shader, point, time, seed), intensity);
}

function shade(shader: SpatialShader, point: Point, time: number, seed: number): Rgb {
  switch (shader) {
    case "wave":
      return wave(point, time);
    case "plasma":
      return plasma(point, time);
    case "storm":
      return storm(point, time, seed);
    case "aurora_spatial":
      return aurora(point, time);
    default: {
      const exhaustive: never = shader;
      throw new Error(`unknown shader ${String(exhaustive)}`);
    }
  }
}

/** One bright crest crosses the room every four seconds, each in the next color. */
function wave({ x }: Point, time: number): Rgb {
  const travelled = x - time * WAVE_UNITS_PER_SECOND;
  const crest = swing((travelled / WAVE_LENGTH) * 2 * Math.PI + Math.PI / 2) ** 2;
  return scale(gradient(WAVE_COLORS, travelled / (WAVE_LENGTH * WAVE_COLORS.length)), 0.06 + 0.94 * crest);
}

/** Four waves of different length and direction, one of them a ring around a wandering center. */
function plasma({ x, y }: Point, time: number): Rgb {
  const ring = Math.hypot(x - 0.4 * Math.cos(time * 0.31), y - 0.4 * Math.sin(time * 0.23));
  const field = (Math.sin(2.6 * x + 0.7 * time) + Math.sin(2.1 * y - 0.9 * time) + Math.sin(1.7 * (x + y) + 0.5 * time) + Math.sin(3.4 * ring - 1.1 * time)) / 4;
  return scale(gradient([VIOLET, ROSE, AMBER, TEAL], field * 0.6 + time * 0.02), 0.3 + 0.7 * swing(field * 4 + time * 0.4));
}

function storm(point: Point, time: number, seed: number): Rgb {
  const sky = scale(INDIGO, 0.12 + 0.06 * swing(1.3 * point.x - 0.9 * point.y + 0.35 * time));
  const slot = Math.floor(time / STRIKE_SLOT);
  const flash = Math.min(1, strike(point, time, seed, slot) + strike(point, time, seed, slot - 1));
  return mix(sky, LIGHTNING, flash);
}

/** A strike is two strokes at one place. Its light fades with time and with distance. */
function strike(point: Point, time: number, seed: number, slot: number): number {
  const roll = (salt: number): number => random(seed, slot, salt);
  if (roll(0) > STRIKE_CHANCE) return 0;
  const since = time - slot * STRIKE_SLOT - roll(1);
  const again = since - (0.1 + 0.15 * roll(2));
  const distance = Math.hypot(point.x - (roll(3) * 2 - 1), point.y - (roll(4) * 2 - 1));
  return (0.7 + 0.3 * roll(5)) * Math.exp(-distance / STRIKE_REACH) * (fade(since) + 0.6 * fade(again));
}

function fade(since: number): number {
  return since < 0 ? 0 : Math.exp(-since / STRIKE_FADE);
}

/** Two sets of bands that drift against each other. */
function aurora({ x }: Point, time: number): Rgb {
  const near = swing(2.4 * x - 0.22 * time + 0.8 * Math.sin(time * 0.07)) ** 2;
  const far = swing(4.1 * x + 0.13 * time + 1.7) ** 3;
  return scale(gradient([GREEN, TEAL, VIOLET, TEAL], 0.22 * x + 0.015 * time), Math.min(1, 0.08 + 0.7 * near + 0.35 * far));
}

/** A sine from 0 to 1. */
function swing(phase: number): number {
  return 0.5 + 0.5 * Math.sin(phase);
}

/** Runs once through the colors, and back to the first, as `at` goes from 0 to 1. */
function gradient(colors: readonly Rgb[], at: number): Rgb {
  const place = (at - Math.floor(at)) * colors.length;
  const index = Math.floor(place) % colors.length;
  return mix(colors[index] ?? BLUE, colors[(index + 1) % colors.length] ?? BLUE, place - Math.floor(place));
}

function mix(from: Rgb, to: Rgb, share: number): Rgb {
  const blend = (a: number, b: number): number => a + (b - a) * share;
  return { r: blend(from.r, to.r), g: blend(from.g, to.g), b: blend(from.b, to.b) };
}

function scale({ r, g, b }: Rgb, by: number): Rgb {
  return { r: r * by, g: g * by, b: b * by };
}

/** From 0 up to 1, and always the same for the same three whole numbers. */
function random(seed: number, slot: number, salt: number): number {
  let hash = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(slot + 1, 0xc2b2ae35) ^ Math.imul(salt + 1, 0x27d4eb2f);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39);
  return ((hash ^ (hash >>> 15)) >>> 0) / 2 ** 32;
}
