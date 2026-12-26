import { describe, expect, test } from "bun:test";
import { lampStops, shutDown } from "../src/shutdown.ts";
import { createClock } from "./support/clock.ts";
import { createSpatialRig, MIXED_AREA } from "./support/spatial-bridge.ts";

const never = () => new Promise<void>(() => undefined);

function rig() {
  const clock = createClock();
  const exits: Array<{ code: number; at: number }> = [];
  const log: string[] = [];
  return { clock, exits, log, ports: { setTimer: clock.setTimer, exit: (code: number) => void exits.push({ code, at: clock.now() }), log: (line: string) => void log.push(line) } };
}

describe("shutdown", () => {
  test("exits once every stop is done", async () => {
    const { clock, exits, log, ports } = rig();
    const wait = (ms: number) => () => new Promise<void>((resolve) => void clock.setTimer(resolve, ms));
    void shutDown([wait(300), wait(900)], ports);
    await clock.advance(10_000);
    expect(exits).toEqual([{ code: 0, at: 900 }]);
    expect(log).toEqual([]);
  });

  test("a stop that fails is logged and does not cut the others short", async () => {
    const { clock, exits, log, ports } = rig();
    const slow = () => new Promise<void>((resolve) => void clock.setTimer(resolve, 500));
    const throws = (): Promise<void> => {
      throw new Error("bridge is not paired");
    };
    void shutDown([() => Promise.reject(new Error("bridge returned HTTP 503")), throws, slow], ports);
    await clock.advance(10_000);
    expect(exits).toEqual([{ code: 0, at: 500 }]);
    expect(log).toEqual(["shutdown: bridge returned HTTP 503", "shutdown: bridge is not paired"]);
  });

  test("a bridge that never answers holds it for four seconds at most", async () => {
    const { clock, exits, log, ports } = rig();
    void shutDown([never, async () => undefined], ports);
    await clock.advance(3_999);
    expect(exits).toEqual([]);
    await clock.advance(10_000);
    expect(exits).toEqual([{ code: 0, at: 4_000 }]);
    expect(log).toEqual(["shutdown: gave up after 4 seconds"]);
  });
});

describe("lamp stops", () => {
  test("end a pattern's stream, then put its lamps back", async () => {
    const rig = createSpatialRig();
    const before = structuredClone(rig.lamps);
    await rig.engine.start(rig.session, { stage: MIXED_AREA, shader: "wave", speed: 1, intensity: 1 });
    Object.assign(rig.lamps["lamp-a"]!, { brightness: 3, xy: { x: 0.1, y: 0.7 } });
    await Promise.all(lampStops(rig.engine, rig.entertainment, async () => undefined).map((stop) => stop()));
    expect(rig.lamps).toEqual(before);
    expect(rig.entertainment.status()).toBeNull();
  });

  test("end a plain stream, and an effect even when the pattern cannot be stopped", async () => {
    const rig = createSpatialRig();
    await rig.entertainment.start(rig.session, MIXED_AREA);
    let ended = false;
    const stuck = { stop: () => Promise.reject(new Error("bridge is away")) };
    await Promise.allSettled(lampStops(stuck, rig.entertainment, async () => void (ended = true)).map((stop) => stop()));
    expect([rig.entertainment.status(), ended]).toEqual([null, true]);
  });
});
