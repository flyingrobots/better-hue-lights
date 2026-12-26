/**
 * Turns a stream of slider positions into a few bridge writes.
 *
 * Writes start at least `intervalMs` apart, one at a time, and each one sends the newest value. The committed value is
 * always the last one sent. The first preview waits a full interval, so a tap writes once instead of twice.
 */
export type LiveWriterPorts<T> = {
  intervalMs: number;
  now: () => number;
  /** Starts a timer and returns a function that cancels it. */
  setTimer: (run: () => void, ms: number) => () => void;
  send: (value: T, final: boolean) => Promise<void>;
  /** Runs when the committed value has been sent, or a drag was dropped, and nothing is left to do. */
  settled: () => void;
};

export type LiveWriter<T> = {
  move: (value: T) => void;
  commit: (value: T) => void;
  /** Ends a drag that turned into a scroll. It writes nothing unless a preview already went out. */
  cancel: () => void;
};

export function createLiveWriter<T>(ports: LiveWriterPorts<T>): LiveWriter<T> {
  let queued: { value: T; final: boolean } | null = null;
  let latest: { value: T } | null = null;
  /** A committed value that has not been sent yet. A later drag may replace it in the queue, but must not lose it. */
  let owed: { value: T } | null = null;
  let lastStart = -Infinity;
  let inFlight = false;
  let previewed = false;
  let open = false;
  let stopTimer: (() => void) | null = null;

  function schedule(wait: number): void {
    if (inFlight || queued === null) return;
    stopTimer?.();
    stopTimer = null;
    if (wait <= 0) {
      void start();
      return;
    }
    stopTimer = ports.setTimer(() => {
      stopTimer = null;
      void start();
    }, wait);
  }

  function untilNextWrite(): number {
    return lastStart + ports.intervalMs - ports.now();
  }

  async function start(): Promise<void> {
    const next = queued;
    if (next === null || inFlight) return;
    queued = null;
    inFlight = true;
    previewed = !next.final;
    if (next.final) owed = null;
    lastStart = ports.now();
    try {
      await ports.send(next.value, next.final);
    } catch {
      // The sender reports a failed commit. A failed preview is replaced by the next value.
    }
    inFlight = false;
    if (queued !== null) schedule(untilNextWrite());
    else if (next.final) settle();
  }

  function settle(): void {
    if (!open) return;
    open = false;
    previewed = false;
    latest = null;
    ports.settled();
  }

  function commit(value: T): void {
    open = true;
    latest = { value };
    owed = { value };
    queued = { value, final: true };
    schedule(untilNextWrite());
  }

  return {
    move(value) {
      open = true;
      latest = { value };
      queued = { value, final: false };
      if (stopTimer === null) schedule(Math.max(untilNextWrite(), previewed ? 0 : ports.intervalMs));
    },
    commit,
    cancel() {
      if (!open || latest === null) return;
      const keep = previewed ? latest : owed;
      if (keep !== null) {
        commit(keep.value);
        return;
      }
      queued = null;
      stopTimer?.();
      stopTimer = null;
      if (!inFlight) settle();
    },
  };
}
