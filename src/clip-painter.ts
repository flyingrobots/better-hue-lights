import { linearToXy } from "./scene-palette.ts";
import type { Rgb } from "./spatial-shaders.ts";

/** Hue asks for no more than about ten light commands a second. */
export const WRITE_GAP_MS = 100;
const FIRST_FADE_MS = 400;
/** A color this close to what the lamp has is not worth a write. */
const TOO_CLOSE = 0.01;
/** A rise in brightness this big is a flash. */
const FLASH_RISE = 0.2;
const MAX_FAILURES = 10;

export type PaintedLamp = { id: string; color: boolean };
/** One color for each lamp. `sudden` lets brightness jump up instead of fading. */
export type Painting = { colors: readonly Rgb[]; sudden: boolean };

export type ClipPainterPorts = {
  write: (lightId: string, body: string) => Promise<void>;
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  log: (line: string) => void;
  /** The bridge refused so many writes in a row that the painter stopped. */
  onGivenUp: (reason: string) => void;
};

export type ClipPainter = {
  /** Resolves once no write is on its way. */
  stop: () => Promise<void>;
};

type Painted = { color: Rgb; at: number };

/**
 * Paints a moving pattern with ordinary light writes, one at a time. Each turn goes to the lamp that is furthest from
 * its color, which then fades there over about the time until its next turn.
 */
export function createClipPainter(lamps: readonly PaintedLamp[], paint: () => Painting, ports: ClipPainterPorts): ClipPainter {
  const painted = new Map<string, Painted>();
  const lit = new Set<string>();
  let failures = 0;
  let stopped = false;
  let onItsWay: Promise<void> = Promise.resolve();
  let cancelTimer = (): void => undefined;

  function turn(): void {
    const { colors, sudden } = paint();
    const now = ports.now();
    const next = lamps
      .flatMap((lamp, index) => {
        const color = colors[index];
        return color === undefined ? [] : [{ lamp, color, distance: distance(color, painted.get(lamp.id)?.color) }];
      })
      .sort((a, b) => b.distance - a.distance)[0];
    if (next === undefined || next.distance < TOO_CLOSE) {
      cancelTimer = ports.setTimer(turn, WRITE_GAP_MS);
      return;
    }
    const { lamp, color } = next;
    const before = painted.get(lamp.id);
    const flash = sudden && before !== undefined && peak(color) - peak(before.color) > FLASH_RISE;
    const duration = before === undefined ? FIRST_FADE_MS : flash ? 0 : now - before.at;
    // Kept after a failure too, so one bad lamp does not take every turn.
    painted.set(lamp.id, { color, at: now });
    onItsWay = ports.write(lamp.id, bodyFor(lamp, color, duration, !lit.has(lamp.id))).then(
      () => {
        failures = 0;
        lit.add(lamp.id);
      },
      (error: unknown) => failed(error),
    ).then(() => {
      if (!stopped) cancelTimer = ports.setTimer(turn, Math.max(0, now + WRITE_GAP_MS - ports.now()));
    });
  }

  function failed(error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    failures += 1;
    if (failures < MAX_FAILURES || stopped) return;
    stopped = true;
    ports.log(`light pattern ended after ${failures} failed writes: ${reason}`);
    ports.onGivenUp(reason);
  }

  turn();
  return {
    stop: () => {
      stopped = true;
      cancelTimer();
      return onItsWay;
    },
  };
}

function bodyFor(lamp: PaintedLamp, color: Rgb, duration: number, first: boolean): string {
  const xy = lamp.color ? linearToXy(color) : null;
  return JSON.stringify({
    // Later writes leave this out, so a lamp somebody switches off stays off.
    ...(first ? { on: { on: true } } : {}),
    dimming: { brightness: Math.min(100, Math.max(1, peak(color) * 100)) },
    ...(xy === null ? {} : { color: { xy } }),
    dynamics: { duration: Math.round(duration) },
  });
}

function peak({ r, g, b }: Rgb): number {
  return Math.max(r, g, b);
}

/** A lamp that has not been painted yet goes before all others. */
function distance(to: Rgb, from: Rgb | undefined): number {
  if (from === undefined) return Infinity;
  return Math.max(Math.abs(to.r - from.r), Math.abs(to.g - from.g), Math.abs(to.b - from.b));
}
