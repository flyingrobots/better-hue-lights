import { effectToRestore } from "./bulb-effects.ts";
import { clipWarnings } from "./clip-result.ts";
import type { HouseLight } from "./house.ts";
import type { HueSession } from "./hue-session.ts";

/** How something that moved lamps ended. `warnings` says what went wrong while they were put back, each problem once. */
export type MotionStop = { status: "stopped" | "idle"; warnings: string[] };

/**
 * Puts lamps back to how they were before an effect or a light pattern, and returns what went wrong, each problem once. It
 * never throws, so one lamp that fails does not hide the others.
 */
export async function restoreLamps(session: Pick<HueSession, "request">, lamps: readonly HouseLight[], fadeMs: number): Promise<string[]> {
  const results = await Promise.all(lamps.map(async (lamp) => {
    try {
      const answer = await session.request({ method: "PUT", path: `/clip/v2/resource/light/${lamp.id}`, body: restoreBody(lamp, fadeMs) });
      // A lamp that was silent all along has nothing new to report.
      return lamp.reachable === false ? [] : clipWarnings(answer);
    } catch (error) {
      return [messageOf(error)];
    }
  }));
  return unique(results.flat());
}

/** Also gives a lamp that was off its old color back, so that it does not come on in the effect's color later. */
function restoreBody(lamp: HouseLight, fadeMs: number): string {
  // The bridge reports xy in white mode too, so a mirek decides the mode.
  const white = lamp.mirek !== null && lamp.mirekMin !== null;
  const color = white ? { color_temperature: { mirek: lamp.mirek } } : lamp.color && lamp.xy !== null ? { color: { xy: lamp.xy } } : null;
  const effect = effectToRestore(lamp, lamp, color !== null);
  return JSON.stringify({
    on: { on: lamp.on },
    ...(lamp.brightness === null ? {} : { dimming: { brightness: lamp.brightness } }),
    // A bulb effect brings its own color.
    ...(lamp.activeEffect === null ? color : {}),
    ...(effect === undefined ? {} : { effects: { effect } }),
    dynamics: { duration: fadeMs },
  });
}

/** Two things that ended together, as one. */
export function joinStops(a: MotionStop, b: MotionStop): MotionStop {
  return { status: a.status === "stopped" ? a.status : b.status, warnings: unique([...a.warnings, ...b.warnings]) };
}

export function unique(problems: readonly string[]): string[] {
  return [...new Set(problems)];
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
