import type { Entertainment } from "./entertainment.ts";
import type { SpatialEngine } from "./spatial-engine.ts";

/** Less than the bridge's own request timeout, so that a bridge that is away cannot hold up a restart. */
const GRACE_MS = 4_000;

export type ShutdownPorts = {
  setTimer: (run: () => void, ms: number) => () => void;
  exit: (code: number) => void;
  log: (line: string) => void;
};

/** This process itself. */
const PROCESS: ShutdownPorts = {
  setTimer: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  exit: process.exit,
  log: console.error,
};

/**
 * Puts the lamps back before a signal ends this process. An effect or a pattern runs inside the process that started it, so
 * every program that can start one has to call this. Returns the same ending, for a program that can also be left in another way.
 */
export function shutDownOn(signals: readonly NodeJS.Signals[], stops: ReadonlyArray<() => Promise<unknown>>, ports: ShutdownPorts = PROCESS): () => void {
  const end = () => void shutDown(stops, ports);
  // With `once`, a second signal of the same kind ends the process at once.
  for (const signal of signals) process.once(signal, end);
  return end;
}

/** Everything that has to end so that the lamps go back to how they were. */
export function lampStops(spatial: Pick<SpatialEngine, "stop">, entertainment: Pick<Entertainment, "stop">, endAnimation: () => Promise<unknown>): Array<() => Promise<unknown>> {
  return [
    // In this order, because a pattern whose stream ends first takes its lamps for another app's and does not put them back.
    () => spatial.stop().finally(() => entertainment.stop()),
    endAnimation,
  ];
}

/** Runs the stops side by side, then exits, whether they worked or not. */
export async function shutDown(stops: ReadonlyArray<() => Promise<unknown>>, ports: ShutdownPorts): Promise<void> {
  const done = Promise.allSettled(stops.map(async (stop) => stop()));
  const results = await Promise.race([done, new Promise<null>((resolve) => void ports.setTimer(() => resolve(null), GRACE_MS))]);
  if (results === null) ports.log(`shutdown: gave up after ${GRACE_MS / 1000} seconds`);
  for (const result of results ?? []) {
    if (result.status === "rejected") ports.log(`shutdown: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
  }
  ports.exit(0);
}
