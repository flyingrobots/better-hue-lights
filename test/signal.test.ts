import { describe, expect, test } from "bun:test";
import { messageOf } from "../src/lamp-restore.ts";
import { createSignalRunner, type SignalRequest, type Signalled } from "../src/signal.ts";
import { runUntil } from "./support/clock.ts";
import { createSpatialRig, type BridgeOptions, type SpatialRig } from "./support/spatial-bridge.ts";

const AMBER = { x: 0.56, y: 0.41 };
const BLUE = { x: 0.1532, y: 0.0475 };

/** The runner alone, on a stand-in bridge. Nothing here goes through the owner of the lamps. */
function createRig(options: BridgeOptions = {}) {
  const rig = createSpatialRig(options);
  const runner = createSignalRunner({ setTimer: rig.clock.setTimer });
  const before = structuredClone(rig.lamps);
  const signal = async (request: SignalRequest): Promise<Signalled> => runner.signal(rig.session, await rig.session.snapshot(), request);
  return {
    ...rig,
    runner,
    before,
    signal,
    /** Why a signal fails. The clock runs meanwhile, because one that does not fail would otherwise never end. */
    failure: async (request: SignalRequest): Promise<string> => {
      const answer = signal(request).then(() => "it did not fail", messageOf);
      await runUntil(rig.clock, answer);
      return answer;
    },
  };
}

const levels = (rig: Pick<SpatialRig, "writes">, id: string) => rig.writes.filter((write) => write.id === id).map(({ at, body }) => [at, (body.dimming as { brightness: number } | undefined)?.brightness]);

describe("a signal", () => {
  test.each(["lamp-a", "lamp-b", "lamp-c", "lamp-d"])("leaves %s exactly as it was", async (target) => {
    const rig = createRig();
    const signalling = rig.signal({ target });
    await rig.clock.advance(100);
    // Without this, a signal that does nothing would pass.
    expect(rig.lamps[target]).toMatchObject({ on: true, brightness: 80 });
    await runUntil(rig.clock, signalling);
    expect(rig.lamps).toEqual(rig.before);
  });

  // Oracle: the specified half second up and half second down, two times, then the way back.
  test("breathes twice in amber unless told otherwise", async () => {
    const rig = createRig();
    const result = rig.signal({ target: "lamp-a" });
    await runUntil(rig.clock, result);
    expect(await result).toEqual({ target: "The lamp-a", lamps: ["The lamp-a"], status: "done", warnings: [] });
    expect(levels(rig, "lamp-a")).toEqual([[0, 80], [500, 10], [1_000, 80], [1_500, 10], [2_000, 70]]);
    expect(rig.writes[0]?.body).toEqual({ on: { on: true }, dimming: { brightness: 80 }, color: { xy: AMBER }, dynamics: { duration: 500 } });
    expect(rig.writes[1]?.body).toMatchObject({ dynamics: { duration: 500 } });
  });

  test.each([["amber", AMBER], ["green", { x: 0.17, y: 0.7 }], ["red", { x: 0.6915, y: 0.3083 }], ["blue", BLUE], [{ x: 0.3, y: 0.2 }, { x: 0.3, y: 0.2 }]] as const)("in %p shows that color", async (color, xy) => {
    const rig = createRig();
    void rig.signal({ target: "lamp-a", color, pulses: 1 });
    await rig.clock.advance(100);
    expect(rig.lamps["lamp-a"]?.xy).toEqual(xy);
  });

  test("in the pulse style fades faster than it breathes", async () => {
    const rig = createRig();
    await runUntil(rig.clock, rig.signal({ target: "lamp-a", style: "pulse", pulses: 1 }));
    expect(rig.writes[0]?.body).toMatchObject({ dynamics: { duration: 100 } });
  });

  // Oracle: WCAG 2.3.1 allows at most three flashes in any second.
  test.each(["breathe", "pulse"] as const)("in the %s style never flashes more than three times in one second", async (style) => {
    const rig = createRig();
    await runUntil(rig.clock, Promise.all([rig.signal({ target: "lamp-a", style, pulses: 4 }), rig.signal({ target: "lamp-a", style, pulses: 4 })]));
    const flashes = levels(rig, "lamp-a").filter(([, level]) => level === 80).map(([at]) => at ?? 0);
    expect(flashes).toHaveLength(8);
    for (const start of flashes) expect(flashes.filter((at) => at >= start && at < start + 1_000).length).toBeLessThanOrEqual(3);
  });

  test("on a lamp without color changes only its brightness", async () => {
    const rig = createRig();
    await runUntil(rig.clock, rig.signal({ target: "lamp-c" }));
    expect(rig.writes.length).toBeGreaterThan(0);
    expect(rig.writes.some(({ body }) => "color" in body)).toBe(false);
  });

  test("answers only when the lamps are back and their fade is over", async () => {
    const rig = createRig({ writeMs: 20 });
    expect(await runUntil(rig.clock, rig.signal({ target: "lamp-a", pulses: 1 }))).toBeGreaterThanOrEqual(1_400);
  });

  test("reports a lamp that may not have followed, once", async () => {
    const rig = createRig();
    rig.trouble["lamp-a"] = "warns";
    const result = rig.signal({ target: "lamp-a" });
    await runUntil(rig.clock, result);
    expect((await result).warnings).toEqual(["lamp-a may not have followed"]);
  });

  test("that the bridge refuses puts the other lamps back, then says why", async () => {
    const rig = createRig({ writeMs: 20 });
    rig.trouble["lamp-b"] = "refuses";
    const result = rig.signal({ target: "Living room" });
    await runUntil(rig.clock, result);
    await expect(result).rejects.toThrow(/^bridge returned HTTP 503$/);
    expect(rig.lamps).toEqual(rig.before);
  });

  test("starts from what the bridge says now, not from an old copy of the house", async () => {
    const rig = createRig();
    await rig.session.snapshot();
    rig.lamps["lamp-a"]!.brightness = 33;
    await runUntil(rig.clock, rig.signal({ target: "lamp-a" }));
    expect(rig.lamps["lamp-a"]?.brightness).toBe(33);
  });

  test("that cannot read the bridge writes nothing", async () => {
    const rig = createRig();
    await rig.session.snapshot();
    rig.failReads(true);
    expect(await rig.failure({ target: "lamp-a" })).toBe("bridge returned HTTP 503");
    expect(rig.writes).toEqual([]);
  });
});

describe("the target of a signal", () => {
  const lampsOf = async (target: string, options: BridgeOptions = {}): Promise<string[]> => {
    const rig = createRig(options);
    const result = rig.signal({ target, pulses: 1 });
    await runUntil(rig.clock, result);
    return (await result).lamps;
  };

  test.each([
    ["a light id", "lamp-a", ["The lamp-a"]],
    ["a light name", "the LAMP-A", ["The lamp-a"]],
    ["part of a light name", "mp-a", ["The lamp-a"]],
    ["a room id", "room-kitchen", ["The lamp-d"]],
    ["a room name", "kitchen", ["The lamp-d"]],
    ["part of a room name", "living", ["The lamp-a", "The lamp-b", "The lamp-c"]],
    ["a zone name", "Both", ["The lamp-a", "The lamp-b", "The lamp-d"]],
  ])("can be %s", async (_name, target, lamps) => {
    expect(await lampsOf(target)).toEqual(lamps);
  });

  test("leaves out a lamp that does not answer", async () => {
    expect(await lampsOf("Living room", { silent: ["lamp-b"] })).toEqual(["The lamp-a", "The lamp-c"]);
  });

  test.each([
    ["is unknown", "garage", {}, "no light or room matches garage"],
    ["fits several", "lamp", {}, "The lamp-a, The lamp-b"],
    ["is a plug, which must not be switched", "plug-p", {}, "The plug-p cannot dim"],
    ["does not answer", "lamp-a", { silent: ["lamp-a"] }, "The lamp-a is not answering"],
    ["is a room where nothing answers", "Kitchen", { silent: ["lamp-d"] }, "no lamp in Kitchen can signal"],
  ])("is refused when it %s", async (_name, target, options, reason) => {
    const rig = createRig(options);
    expect(await rig.failure({ target })).toContain(reason);
    expect(rig.writes).toEqual([]);
  });

  test.each([{ pulses: 0 }, { pulses: 5 }, { pulses: 1.5 }, { color: { x: 2, y: 0 } }, { target: " " }])("%p is refused", async (part) => {
    const rig = createRig();
    expect(await rig.failure({ target: "lamp-a", ...part })).toContain(Object.keys(part)[0]!);
    expect(rig.writes).toEqual([]);
  });
});

describe("two signals", () => {
  test("on one lamp take turns, and the light from before both comes back", async () => {
    const rig = createRig({ writeMs: 20 });
    const first = rig.signal({ target: "lamp-a", pulses: 1 });
    await rig.clock.advance(300);
    const second = rig.signal({ target: "lamp-a", color: "blue", pulses: 1 });
    await runUntil(rig.clock, Promise.all([first, second]));
    expect(levels(rig, "lamp-a").map(([, level]) => level)).toEqual([80, 10, 70, 80, 10, 70]);
    expect(rig.lamps).toEqual(rig.before);
  });

  test("on different lamps run side by side", async () => {
    const rig = createRig();
    void rig.signal({ target: "lamp-a" });
    void rig.signal({ target: "lamp-d" });
    await rig.clock.advance(100);
    expect([rig.lamps["lamp-a"]?.brightness, rig.lamps["lamp-d"]?.brightness]).toEqual([80, 80]);
  });

  // The first one leaves the lamp in its own color. The second one must not take that for the light to go back to.
  test("on one lamp go back to the first light even when the first signal could not put it back", async () => {
    const rig = createRig();
    const first = rig.signal({ target: "lamp-a", pulses: 1 });
    await rig.clock.advance(900);
    rig.trouble["lamp-a"] = "warns";
    const second = rig.signal({ target: "lamp-a", color: "blue", pulses: 1 });
    await rig.clock.advance(200);
    delete rig.trouble["lamp-a"];
    await runUntil(rig.clock, Promise.all([first, second]));
    expect((await first).warnings).toHaveLength(1);
    expect(rig.lamps).toEqual(rig.before);
  });

  test("and more wait in a line that has an end", async () => {
    const rig = createRig();
    const results = Array.from({ length: 9 }, () => rig.signal({ target: "lamp-a", pulses: 1 }).then(({ status }) => status, messageOf));
    await runUntil(rig.clock, Promise.all(results));
    expect(await Promise.all(results)).toEqual([...Array.from({ length: 8 }, () => "done"), "too many signals are waiting; try again in a few seconds"]);
    expect(rig.lamps).toEqual(rig.before);
  });
});

describe("cancelling", () => {
  test("ends the signal at once, and nothing is written after it", async () => {
    const rig = createRig({ writeMs: 20 });
    const result = rig.signal({ target: "lamp-a" });
    await rig.clock.advance(300);
    const cancelling = rig.runner.cancel(["lamp-a"]);
    expect(await runUntil(rig.clock, cancelling)).toBeLessThanOrEqual(50);
    const written = rig.writes.length;
    // What somebody writes now is what stays.
    rig.lamps["lamp-a"] = { on: true, brightness: 12, xy: { x: 0.2, y: 0.2 } };
    await rig.clock.advance(10_000);
    expect(rig.writes).toHaveLength(written);
    expect(rig.lamps["lamp-a"]?.brightness).toBe(12);
    expect((await result).status).toBe("cancelled");
  });

  // Somebody may change only the brightness, which would leave the lamp amber. So its own light is back before their write.
  test("gives the lamps their own light back before it is done", async () => {
    const rig = createRig({ writeMs: 20 });
    void rig.signal({ target: "Living room" });
    await rig.clock.advance(300);
    const cancelling = rig.runner.cancel(["lamp-a"]);
    await runUntil(rig.clock, cancelling);
    expect(await cancelling).toEqual({ status: "stopped", warnings: [] });
    expect(rig.lamps).toEqual(rig.before);
  });

  test("waits for a write that is on its way", async () => {
    const rig = createRig({ writeMs: 200 });
    void rig.signal({ target: "lamp-a" });
    await rig.clock.advance(50);
    await runUntil(rig.clock, rig.runner.cancel(["lamp-a"]));
    await rig.clock.advance(1_000);
    expect(rig.lamps).toEqual(rig.before);
  });

  test("also drops a signal that is waiting, without waiting for the one before it", async () => {
    const rig = createRig();
    const first = rig.signal({ target: "lamp-a" });
    await rig.clock.advance(100);
    const second = rig.signal({ target: "Living room" });
    await rig.clock.advance(100);
    expect(await runUntil(rig.clock, rig.runner.cancel(["lamp-b"]))).toBeLessThanOrEqual(50);
    expect((await second).status).toBe("cancelled");
    await runUntil(rig.clock, first);
    expect((await first).status).toBe("done");
    expect(rig.writes.some(({ id }) => id === "lamp-b")).toBe(false);
  });

  test("leaves a signal on other lamps alone", async () => {
    const rig = createRig();
    const result = rig.signal({ target: "lamp-a" });
    await rig.clock.advance(100);
    expect(await rig.runner.cancel(["lamp-d"])).toEqual({ status: "idle", warnings: [] });
    await runUntil(rig.clock, result);
    expect((await result).status).toBe("done");
  });

  test("everything ends every signal", async () => {
    const rig = createRig();
    const results = [rig.signal({ target: "lamp-a" }), rig.signal({ target: "lamp-d" })];
    await rig.clock.advance(100);
    await runUntil(rig.clock, rig.runner.cancel("all"));
    expect((await Promise.all(results)).map(({ status }) => status)).toEqual(["cancelled", "cancelled"]);
    expect(rig.lamps).toEqual(rig.before);
  });
});

describe("what the house looks like meanwhile", () => {
  test("is what it was before, from the first write until the lamps are back", async () => {
    const rig = createRig({ writeMs: 20 });
    const was = (await rig.session.snapshot()).lights;
    const result = rig.signal({ target: "Living room" });
    let over = false;
    void result.then(() => (over = true));
    let hidden = 0;
    while (!over) {
      await rig.clock.advance(50);
      const real = await rig.session.refreshLights();
      if (real.lights[0]?.brightness !== 70) hidden += 1;
      expect(rig.runner.steady(real).lights).toEqual(was);
    }
    expect(hidden).toBeGreaterThan(10);
  });

  test("is the real one again after a signal", async () => {
    const rig = createRig();
    await runUntil(rig.clock, rig.signal({ target: "lamp-a" }));
    rig.lamps["lamp-a"]!.brightness = 5;
    const real = await rig.session.refreshLights();
    expect(rig.runner.steady(real)).toBe(real);
  });

  // The page asks for the house again in the middle, so the server's own copy has the signal in it.
  test("is right in the server's copy as soon as a signal is over", async () => {
    const rig = createRig();
    const result = rig.signal({ target: "lamp-a" });
    await rig.clock.advance(700);
    expect((await rig.session.refreshLights()).lights[0]?.brightness).toBe(10);
    await runUntil(rig.clock, result);
    expect(rig.runner.steady(await rig.session.snapshot()).lights[0]?.brightness).toBe(70);
  });

  test("still shows what happens to other lamps", async () => {
    const rig = createRig();
    void rig.signal({ target: "lamp-a" });
    await rig.clock.advance(100);
    rig.lamps["lamp-d"]!.brightness = 5;
    const shown = rig.runner.steady(await rig.session.refreshLights());
    expect(shown.lights.map(({ id, brightness }) => [id, brightness])).toContainEqual(["lamp-d", 5]);
  });
});
