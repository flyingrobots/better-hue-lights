export type ManualClock = {
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  /** Runs due timers in order, letting promises settle between them. */
  advance: (ms: number) => Promise<void>;
};

export function createClock(): ManualClock {
  let now = 0;
  let timers: Array<{ at: number; run: () => void }> = [];
  const flush = async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  return {
    now: () => now,
    setTimer: (run, ms) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        timers = timers.filter((candidate) => candidate !== timer);
      };
    },
    advance: async (ms) => {
      const end = now + ms;
      for (;;) {
        await flush();
        const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers = timers.filter((timer) => timer !== next);
        now = next.at;
        next.run();
      }
      now = end;
    },
  };
}
