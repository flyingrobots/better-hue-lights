import { MAX_SPEED, MIN_SPEED, SPATIAL_SHADERS, type Point, type Rgb, type SpatialShader } from "../../../src/spatial-shaders";

export type PatternChoice = { stageId: string | null; shader: SpatialShader; speed: number; intensity: number };

/** The lowest the slider goes. The API also takes 0, which is black. */
export const MIN_INTENSITY = 0.1;
const KEY_STEP = 0.05;
const WRITES_PER_SECOND = 10;

export const SHADER_NAMES: Readonly<Record<SpatialShader, { name: string; detail: string }>> = {
  wave: { name: "Wave", detail: "Color crosses from left to right" },
  plasma: { name: "Plasma", detail: "Slow colors that fold into each other" },
  storm: { name: "Storm", detail: "Indigo sky with lightning" },
  aurora_spatial: { name: "Aurora", detail: "Green and violet bands that drift" },
};

/** The front of the room, where y is 1, is at the top. */
export function dotStyle({ x, y }: Point): { left: string; top: string } {
  return { left: `${(x + 1) * 50}%`, top: `${(1 - y) * 50}%` };
}

export function pointAt(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): Point {
  return inRoom({ x: ((clientX - box.left) / box.width) * 2 - 1, y: 1 - ((clientY - box.top) / box.height) * 2 });
}

/** Null for a key that does not move a dot. */
export function nudged({ x, y }: Point, key: string): Point | null {
  switch (key) {
    case "ArrowLeft":
      return inRoom({ x: x - KEY_STEP, y });
    case "ArrowRight":
      return inRoom({ x: x + KEY_STEP, y });
    case "ArrowUp":
      return inRoom({ x, y: y + KEY_STEP });
    case "ArrowDown":
      return inRoom({ x, y: y - KEY_STEP });
    default:
      return null;
  }
}

function inRoom({ x, y }: Point): Point {
  const within = (value: number): number => Math.round(Math.min(1, Math.max(-1, value)) * 1_000) / 1_000 + 0;
  return { x: within(x), y: within(y) };
}

/** A lamp at a tenth of its power still looks lit, and a screen at a tenth looks black. */
const SCREEN_LIFT = 0.6;

/** A shader color as the screen shows it. The mix is linear light. */
export function rgbBytes({ r, g, b }: Rgb): [number, number, number] {
  const peak = Math.max(r, g, b);
  if (peak <= 0) return [0, 0, 0];
  const byte = (level: number): number => Math.round(gamma(level / peak) * peak ** SCREEN_LIFT * 255);
  return [byte(r), byte(g), byte(b)];
}

function gamma(level: number): number {
  return level <= 0.0031308 ? 12.92 * level : 1.055 * level ** (1 / 2.4) - 0.055;
}

/** How often each of these lamps changes when they take turns. */
export function secondsPerLamp(lamps: number): number {
  return lamps / WRITES_PER_SECOND;
}

export function parsePatternChoice(raw: string | null): PatternChoice {
  const choice: PatternChoice = { stageId: null, shader: "wave", speed: 1, intensity: 1 };
  const stored = parseObject(raw);
  const shader = SPATIAL_SHADERS.find((name) => name === stored.shader);
  if (typeof stored.stageId === "string") choice.stageId = stored.stageId;
  if (shader !== undefined) choice.shader = shader;
  if (inRange(stored.speed, MIN_SPEED, MAX_SPEED)) choice.speed = stored.speed;
  if (inRange(stored.intensity, MIN_INTENSITY, 1)) choice.intensity = stored.intensity;
  return choice;
}

function parseObject(raw: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    return typeof parsed === "object" && parsed !== null ? { ...parsed } : {};
  } catch {
    return {};
  }
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && value >= min && value <= max;
}
