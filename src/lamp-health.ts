/** One line of the health diary: a lamp stopped or started to answer the bridge. */
export type Transition = {
  /** When the server noticed, as an ISO date. */
  at: string;
  lightId: string;
  name: string;
  reachable: boolean;
};

/** `wall_switch` is gone for hours at a time, `flaky` is often gone for a short while. A guess from the times alone. */
export type LampHealthTag = "wall_switch" | "flaky" | "healthy";

export type LampHealth = {
  lightId: string;
  name: string;
  /** Null when the bridge does not say. */
  currentReachable: boolean | null;
  /** Null when the diary has nothing about this lamp. */
  lastChangedAt: string | null;
  drops7d: number;
  totalOfflineMs7d: number;
  tag: LampHealthTag;
};

export type HealthReport = {
  lights: LampHealth[];
  /** The newest changes, newest first. */
  recent: Transition[];
};

export type SeenLamp = { id: string; name: string; reachable: boolean | null };

type Gap = { from: number; to: number; over: boolean };

const HOUR_MS = 3_600_000;
const WINDOW_MS = 7 * 24 * HOUR_MS;
/** People leave a wall switch off for hours. A radio that loses the bridge finds it again much sooner. */
const LONG_MS = 2 * HOUR_MS;
/** Anybody may switch a lamp off for a moment once or twice. */
const FEWEST_FLAPS = 3;

/** Looks back seven days. `transitions` are those of this lamp, oldest first. */
export function summarizeLamp(lamp: SeenLamp, transitions: readonly Transition[], now: number): LampHealth {
  const start = now - WINDOW_MS;
  const gaps = gapsIn(transitions, now).filter((gap) => gap.to > start);
  return {
    lightId: lamp.id,
    name: lamp.name,
    currentReachable: lamp.reachable,
    lastChangedAt: transitions.at(-1)?.at ?? null,
    drops7d: gaps.filter((gap) => gap.from >= start).length,
    totalOfflineMs7d: gaps.reduce((sum, gap) => sum + gap.to - Math.max(gap.from, start), 0),
    tag: tagFor(gaps),
  };
}

function tagFor(gaps: readonly Gap[]): LampHealthTag {
  const long = gaps.filter((gap) => gap.to - gap.from >= LONG_MS).length;
  // A lamp that has just gone can still turn out to be either.
  const short = gaps.filter((gap) => gap.over && gap.to - gap.from < LONG_MS).length;
  if (short >= FEWEST_FLAPS && short > long) return "flaky";
  return long > 0 ? "wall_switch" : "healthy";
}

/** The times without the lamp. One that has not ended lasts until `now`. */
function gapsIn(transitions: readonly Transition[], now: number): Gap[] {
  const gaps: Gap[] = [];
  let from: number | null = null;
  for (const { at, reachable } of transitions) {
    if (!reachable) {
      from ??= Date.parse(at);
    } else if (from !== null) {
      gaps.push({ from, to: Date.parse(at), over: true });
      from = null;
    }
  }
  if (from !== null) gaps.push({ from, to: now, over: false });
  return gaps;
}
