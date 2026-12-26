import { describe, expect, test } from "bun:test";
import { createClipPainter, type Painting } from "../src/clip-painter.ts";
import { xyToLinear } from "../src/scene-palette.ts";
import type { Rgb } from "../src/spatial-shaders.ts";
import { createClock } from "./support/clock.ts";

type Body = { on?: { on: boolean }; dimming: { brightness: number }; color?: { xy: { x: number; y: number } }; dynamics: { duration: number } };
const grey = (level: number): Rgb => ({ r: level, g: level, b: level });

function setup(ids: string[], paint: (now: number) => Rgb[], { writeMs = 0, sudden = false, white = [] as string[] } = {}) {
  const clock = createClock();
  const writes: Array<{ at: number; id: string; body: Body }> = [];
  const log: string[] = [];
  const gaveUp: string[] = [];
  let fails = false;
  const painter = createClipPainter(
    ids.map((id) => ({ id, color: !white.includes(id) })),
    (): Painting => ({ colors: paint(clock.now()), sudden }),
    {
      write: async (id, body) => {
        writes.push({ at: clock.now(), id, body: JSON.parse(body) as Body });
        if (writeMs > 0) await new Promise<void>((resolve) => clock.setTimer(resolve, writeMs));
        if (fails) throw new Error("bridge returned HTTP 503");
        log.push(`done ${id}`);
      },
      now: clock.now,
      setTimer: clock.setTimer,
      log: (line) => log.push(line),
      onGivenUp: (reason) => gaveUp.push(reason),
    },
  );
  return { clock, writes, log, gaveUp, painter, fail: (value: boolean) => (fails = value) };
}

describe("clip painter", () => {
  test("starts at most ten writes a second, whatever the number of lamps", async () => {
    const { clock, writes } = setup(["a", "b", "c"], (now) => [0, 1, 2].map((lamp) => grey(0.5 + 0.4 * Math.sin(now / 300 + lamp))));
    await clock.advance(2_000);
    expect(writes.length).toBeGreaterThan(15);
    expect(writes.slice(1).every(({ at }, index) => at - writes[index]!.at >= 100)).toBe(true);
    expect(new Set(writes.map(({ id }) => id)).size).toBe(3);
  });

  test("waits for a slow write before the next one", async () => {
    const { clock, writes } = setup(["a"], (now) => [grey((now % 1_000) / 1_000)], { writeMs: 350 });
    await clock.advance(1_400);
    expect(writes.map(({ at }) => at)).toEqual([0, 350, 700, 1_050, 1_400]);
  });

  test("the lamp that is furthest from its color goes next", async () => {
    const levels: Record<string, number> = { a: 0.5, b: 0.5, c: 0.5 };
    const { clock, writes } = setup(["a", "b", "c"], () => Object.values(levels).map(grey));
    await clock.advance(400);
    writes.length = 0;
    Object.assign(levels, { a: 0.55, b: 0.9, c: 0.6 });
    await clock.advance(300);
    expect(writes.map(({ id }) => id)).toEqual(["b", "c", "a"]);
  });

  test("a color that has not changed is not written again", async () => {
    const { clock, writes } = setup(["a"], () => [grey(0.5)]);
    await clock.advance(5_000);
    expect(writes).toHaveLength(1);
  });

  test("sends brightness and hue apart, and only brightness to a white lamp", async () => {
    const { clock, writes } = setup(["a", "b"], () => [{ r: 0.4, g: 0, b: 0.1 }, { r: 0.4, g: 0, b: 0.1 }], { white: ["b"] });
    await clock.advance(200);
    const [color, white] = [writes.find(({ id }) => id === "a")!.body, writes.find(({ id }) => id === "b")!.body];
    expect(color.dimming.brightness).toBeCloseTo(40, 5);
    const shown = xyToLinear(color.color!.xy.x, color.color!.xy.y);
    expect([shown.r, shown.g, shown.b].map((level) => level.toFixed(2))).toEqual(["1.00", "0.00", "0.25"]);
    expect(white.color).toBeUndefined();
    expect(white.dimming.brightness).toBeCloseTo(40, 5);
  });

  // The bridge refuses a brightness of 0, and black has no hue.
  test("black is the dimmest the lamp goes", async () => {
    const { clock, writes } = setup(["a"], () => [grey(0)]);
    await clock.advance(100);
    expect(writes[0]?.body.dimming.brightness).toBe(1);
    expect(writes[0]?.body.color).toBeUndefined();
  });

  // A lamp switched off at the wall or in another app has to stay off.
  test("only a lamp's first write turns it on", async () => {
    const { clock, writes } = setup(["a"], (now) => [grey(0.2 + (now % 700) / 1_000)]);
    await clock.advance(1_000);
    expect(writes.length).toBeGreaterThan(3);
    expect(writes.map(({ body }) => body.on)).toEqual([{ on: true }, ...writes.slice(1).map(() => undefined)]);
  });

  test("a lamp fades over the time since its last write", async () => {
    const levels = [0.2, 0.2];
    const { clock, writes } = setup(["a", "b"], () => levels.map(grey));
    await clock.advance(650);
    levels[0] = 0.6;
    await clock.advance(100);
    expect(writes.at(-1)).toMatchObject({ id: "a", at: 700, body: { dynamics: { duration: 700 } } });
  });

  test("lightning is there at once and fades after", async () => {
    let level = 0.1;
    const { clock, writes } = setup(["a"], () => [grey(level)], { sudden: true });
    await clock.advance(450);
    level = 0.9;
    await clock.advance(100);
    level = 0.3;
    await clock.advance(100);
    expect(writes.slice(1).map(({ body }) => body.dynamics.duration)).toEqual([0, 100]);
  });

  test("a stop waits for the write that is on its way", async () => {
    const { clock, log, writes, painter } = setup(["a"], (now) => [grey((now % 900) / 900)], { writeMs: 80 });
    await clock.advance(10);
    let stopped = false;
    const stop = painter.stop().then(() => (stopped = true));
    await clock.advance(20);
    expect(stopped).toBe(false);
    await clock.advance(100);
    await stop;
    expect(log).toEqual(["done a"]);
    await clock.advance(1_000);
    expect(writes).toHaveLength(1);
  });

  test("one failure is passed over, and ten in a row end it", async () => {
    const { clock, writes, gaveUp, fail } = setup(["a"], (now) => [grey((now % 730) / 730)]);
    fail(true);
    await clock.advance(450);
    fail(false);
    await clock.advance(500);
    expect(gaveUp).toEqual([]);
    fail(true);
    // The five from before do not count towards these.
    await clock.advance(700);
    expect(gaveUp).toEqual([]);
    await clock.advance(3_000);
    expect(gaveUp).toEqual(["bridge returned HTTP 503"]);
    const sent = writes.length;
    await clock.advance(2_000);
    expect(writes).toHaveLength(sent);
  });
});
