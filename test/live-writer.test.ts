import { describe, expect, test } from "bun:test";
import { createLiveWriter } from "../web/src/lib/live-writer.ts";

const INTERVAL = 180;

describe("live writer", () => {
  test("a drag writes at most once per interval and always sends the newest value", async () => {
    const rig = createRig(20);
    for (let step = 0; step < 100; step += 1) {
      rig.writer.move(step);
      await rig.advance(10);
    }
    rig.writer.commit(100);
    await rig.advance(1000);
    const gaps = rig.sent.slice(1).map((write, index) => write.at - (rig.sent[index]?.at ?? 0));
    expect(rig.sent.length).toBeGreaterThan(4);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(INTERVAL);
    expect(rig.sent.at(-1)).toMatchObject({ value: 100, final: true });
    expect(rig.sent.filter((write) => write.final)).toHaveLength(1);
  });

  test("a quick tap writes once", async () => {
    const rig = createRig(20);
    rig.writer.move(5);
    await rig.advance(60);
    rig.writer.commit(5);
    await rig.advance(1000);
    expect(rig.sent).toEqual([{ value: 5, final: true, at: 60 }]);
  });

  test("a slow bridge never has two writes in flight", async () => {
    const rig = createRig(700);
    for (let step = 0; step < 200; step += 1) {
      rig.writer.move(step);
      await rig.advance(10);
    }
    rig.writer.commit(200);
    await rig.advance(3000);
    expect(rig.mostInFlight()).toBe(1);
    expect(rig.sent.at(-1)).toMatchObject({ value: 200, final: true });
  });

  test("a held arrow key does not outrun the interval", async () => {
    const rig = createRig(5);
    for (let step = 0; step < 60; step += 1) {
      rig.writer.move(step);
      rig.writer.commit(step);
      await rig.advance(30);
    }
    await rig.advance(1000);
    const gaps = rig.sent.slice(1).map((write, index) => write.at - (rig.sent[index]?.at ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(INTERVAL);
    expect(rig.sent.at(-1)?.value).toBe(59);
  });

  test("a failed preview does not stop the committed value", async () => {
    const rig = createRig(20, (write) => !write.final);
    rig.writer.move(1);
    await rig.advance(400);
    rig.writer.commit(2);
    await rig.advance(1000);
    expect(rig.sent.map((write) => write.value)).toEqual([1, 2]);
    expect(rig.settled()).toBe(1);
  });

  test("reports settled once, after the committed write returns", async () => {
    const rig = createRig(300);
    rig.writer.commit(1);
    await rig.advance(299);
    expect(rig.settled()).toBe(0);
    await rig.advance(2);
    expect(rig.settled()).toBe(1);
  });

  test("a new drag during the committed write keeps the session open", async () => {
    const rig = createRig(300);
    rig.writer.commit(1);
    await rig.advance(100);
    rig.writer.move(2);
    await rig.advance(250);
    expect(rig.settled()).toBe(0);
    rig.writer.commit(3);
    await rig.advance(1000);
    expect(rig.settled()).toBe(1);
    expect(rig.sent.at(-1)).toMatchObject({ value: 3, final: true });
  });

  test("a drag cancelled before its first write sends nothing", async () => {
    const rig = createRig(20);
    rig.writer.move(5);
    await rig.advance(60);
    rig.writer.cancel();
    await rig.advance(1000);
    expect(rig.sent).toEqual([]);
    expect(rig.settled()).toBe(1);
  });

  test("a cancelled drag does not drop the commit it interrupted", async () => {
    const rig = createRig(20);
    rig.writer.commit(1);
    await rig.advance(50);
    rig.writer.commit(2);
    rig.writer.move(9);
    rig.writer.cancel();
    await rig.advance(1000);
    expect(rig.sent.map(({ value, final }) => [value, final])).toEqual([[1, true], [2, true]]);
    expect(rig.settled()).toBe(2);
  });

  test("a drag cancelled after a preview commits where it stopped", async () => {
    const rig = createRig(20);
    rig.writer.move(5);
    await rig.advance(250);
    rig.writer.move(6);
    rig.writer.cancel();
    await rig.advance(1000);
    expect(rig.sent.map(({ value, final }) => [value, final])).toEqual([[5, false], [6, true]]);
    expect(rig.settled()).toBe(1);
  });
});

/** A hand-driven clock. `latency` is how long the fake bridge takes to answer. */
function createRig(latency: number, fails: (write: { value: number; final: boolean }) => boolean = () => false) {
  let now = 0;
  let inFlight = 0;
  let most = 0;
  let settledCount = 0;
  let timers: Array<{ at: number; run: () => void }> = [];
  const sent: Array<{ value: number; final: boolean; at: number }> = [];
  const setTimer = (run: () => void, ms: number): (() => void) => {
    const timer = { at: now + ms, run };
    timers.push(timer);
    return () => {
      timers = timers.filter((candidate) => candidate !== timer);
    };
  };
  const writer = createLiveWriter<number>({
    intervalMs: INTERVAL,
    now: () => now,
    setTimer,
    send: (value, final) => {
      sent.push({ value, final, at: now });
      inFlight += 1;
      most = Math.max(most, inFlight);
      return new Promise((resolve, reject) => {
        setTimer(() => {
          inFlight -= 1;
          if (fails({ value, final })) reject(new Error("no answer"));
          else resolve();
        }, latency);
      });
    },
    settled: () => {
      settledCount += 1;
    },
  });
  const flush = async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  };
  return {
    writer,
    sent,
    mostInFlight: () => most,
    settled: () => settledCount,
    advance: async (ms: number) => {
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
