import { describe, expect, test } from "bun:test";
import { createEffectEngine } from "../src/effect-engine.ts";
import type { House, HouseLight, HouseRoom } from "../src/house.ts";
import { createClock } from "./support/clock.ts";

const kitchen: HouseRoom = { id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] };
const counter: HouseLight = { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true };
const house: House = { homeGroupedLightId: null, rooms: [kitchen], lights: [counter], scenes: [] };

type Body = { on: { on: boolean }; dimming: { brightness: number }; dynamics: { duration: number } };
type Sent = { id: string; body: Body; at: number };

/** An effect engine on a clock the test moves. `answer` is what the bridge does with a write. */
function rig(answer: (write: Sent) => Promise<string> | string = () => "{}") {
  const clock = createClock();
  const sent: Sent[] = [];
  const log: string[] = [];
  const engine = createEffectEngine({ setTimer: clock.setTimer, log: (line) => void log.push(line) });
  const session = {
    request: async (call: { path: string; body?: string }) => {
      const write = { id: call.path.split("/").at(-1) ?? "", body: JSON.parse(call.body ?? "{}") as Body, at: clock.now() };
      sent.push(write);
      return answer(write);
    },
  };
  return { clock, sent, log, engine, session, levels: () => sent.map(({ body }) => body.dimming.brightness) };
}

const refuses = () => Promise.reject(new Error("bridge did not answer"));

describe("a room effect", () => {
  test("runs its 24 steps, 0.9 seconds apart, and then puts the lamps back by itself", async () => {
    const { clock, sent, log, engine, session, levels } = rig();
    await engine.start(session, house, "Kitchen", "breathe");
    await clock.advance(60_000);
    expect(levels()).toEqual([...Array.from({ length: 24 }, (_, step) => (step % 2 === 0 ? 28 : 82)), 70]);
    expect(sent.map(({ at }) => at)).toEqual(Array.from({ length: 25 }, (_, step) => step * 900));
    expect(engine.status()).toBeNull();
    expect(log).toEqual([]);
  });

  // Breathe writes only a brightness, and that does not end a bulb's own effect.
  test("ends a bulb's own effect with its first step, and gives it back without a color", async () => {
    const { clock, sent, engine, session } = rig();
    const candle = { ...counter, color: true, xy: { x: 0.57, y: 0.39 }, effects: ["candle"], activeEffect: "candle" };
    const plain = { ...counter, id: "light-b", effects: ["candle"] };
    await engine.start(session, { ...house, rooms: [{ ...kitchen, lightIds: ["light-a", "light-b"] }], lights: [candle, plain] }, "Kitchen", "breathe");
    await clock.advance(1_000);
    await engine.stop();
    const effectsOf = (id: string) => sent.filter((write) => write.id === id).map(({ body }) => (body as { effects?: { effect: string } }).effects?.effect);
    expect(effectsOf("light-a")).toEqual(["no_effect", undefined, "candle"]);
    // It ran none, and somebody may have started one since. No color in this write would end that.
    expect(effectsOf("light-b")).toEqual([undefined, undefined, "no_effect"]);
    expect(sent.some(({ body }) => "color" in body)).toBe(false);
  });

  test("ends a bulb's own effect also when it takes over from another room effect", async () => {
    const { clock, sent, engine, session } = rig();
    const candle = { ...counter, effects: ["candle"], activeEffect: "candle" };
    await engine.start(session, { ...house, lights: [candle] }, "Kitchen", "breathe");
    await clock.advance(100);
    // The first effect ended the candle, so the house no longer shows it. Putting the lamp back starts it again.
    await engine.start(session, { ...house, lights: [{ ...candle, activeEffect: null }] }, "Kitchen", "tide");
    await clock.advance(100);
    await engine.stop();
    expect(sent.map(({ body }) => (body as { effects?: { effect: string } }).effects?.effect)).toEqual(["no_effect", "candle", "no_effect", "candle"]);
  });

  test("ends in the pause between two steps, and sends no further step", async () => {
    const { clock, sent, engine, session, levels } = rig();
    await engine.start(session, house, "Kitchen", "breathe");
    await clock.advance(1_300);
    expect(await engine.stop()).toEqual({ status: "stopped", warnings: [] });
    expect(sent.at(-1)?.at).toBe(1_300);
    await clock.advance(60_000);
    expect(levels()).toEqual([28, 82, 70]);
    expect(await engine.stop()).toEqual({ status: "idle", warnings: [] });
  });

  test("keeps running when another room's lamps are freed", async () => {
    const { engine, session } = rig();
    await engine.start(session, house, "Kitchen", "breathe");
    expect(await engine.release(["light-z"])).toEqual({ status: "idle", warnings: [] });
    expect(engine.status()?.animation).toBe("breathe");
  });

  test("ends when a zone that shares one of its lamps takes over", async () => {
    const { engine, session } = rig();
    await engine.start(session, house, "Kitchen", "breathe");
    expect(await engine.release(["light-z", "light-a"])).toEqual({ status: "stopped", warnings: [] });
    expect(engine.status()).toBeNull();
  });

  test("is named while it runs, and not once it is stopped, even while its lamps go back", async () => {
    const { engine, session } = rig();
    const seen: unknown[] = [];
    const stopListening = engine.onChange(() => seen.push(engine.status()?.animation ?? null));
    expect(engine.status()).toBeNull();
    await engine.start(session, house, "Kitchen", "breathe");
    expect(engine.status()).toEqual({ roomId: "room-k", room: "Kitchen", animation: "breathe" });
    await engine.start(session, house, "Kitchen", "tide");
    const stopping = engine.stop();
    expect(engine.status()).toBeNull();
    await stopping;
    stopListening();
    await engine.start(session, house, "Kitchen", "ember");
    expect(seen).toEqual(["breathe", "tide", null]);
  });

  test("that ends by itself says so before its lamps are back", async () => {
    const order: string[] = [];
    const { clock, engine, session } = rig(({ body }) => {
      if (body.dimming.brightness === 70) order.push("lamp goes back");
      return "{}";
    });
    await engine.start(session, house, "Kitchen", "breathe");
    engine.onChange(() => order.push(`running: ${engine.status()?.animation ?? "nothing"}`));
    await clock.advance(60_000);
    expect(order).toEqual(["running: nothing", "lamp goes back"]);
  });

  test("goes on when an effect in a room that does not exist is asked for", async () => {
    const { clock, engine, session, levels } = rig();
    await engine.start(session, house, "Kitchen", "breathe");
    await expect(engine.start(session, house, "Garage", "tide")).rejects.toThrow("Garage");
    await clock.advance(900);
    expect(levels()).toEqual([28, 82]);
  });

  test("waits for the one it replaces to end, and Stop goes back to the light before both", async () => {
    const { clock, engine, session, levels } = rig();
    await engine.start(session, house, "Kitchen", "breathe");
    await clock.advance(100);
    // The house cache follows the bridge, so by now it holds a level the first effect wrote.
    await engine.start(session, { ...house, lights: [{ ...counter, brightness: 28 }] }, "Kitchen", "tide");
    await clock.advance(100);
    await engine.stop();
    expect(levels()).toEqual([28, 70, 18, 70]);
  });

  // Oracle: every lamp has the power, brightness, and mode it had, so an off lamp does not come on later in an effect's color.
  test.each(["ember", "aurora"] as const)("%s gives every lamp its white or color back", async (animation) => {
    const tunable = { ...counter, color: true, mirekMin: 153, mirekMax: 500 };
    const lamps: HouseLight[] = [
      { ...tunable, id: "in-color", xy: { x: 0.2, y: 0.1 } },
      // The bridge reports the xy of a white too.
      { ...tunable, id: "in-white", xy: { x: 0.45, y: 0.41 }, mirek: 366 },
      { ...tunable, id: "off", on: false, brightness: 30, xy: { x: 0.6, y: 0.3 } },
      { ...counter, id: "dimmable" },
    ];
    const { clock, sent, engine, session } = rig();
    await engine.start(session, { ...house, lights: lamps, rooms: [{ ...kitchen, lightIds: lamps.map(({ id }) => id) }] }, "Kitchen", animation);
    await clock.advance(100);
    await engine.stop();
    const dynamics = { duration: 500 };
    expect(Object.fromEntries(lamps.map(({ id }) => [id, sent.filter((write) => write.id === id).at(-1)?.body as unknown]))).toEqual({
      "in-color": { on: { on: true }, dimming: { brightness: 70 }, color: { xy: { x: 0.2, y: 0.1 } }, dynamics },
      "in-white": { on: { on: true }, dimming: { brightness: 70 }, color_temperature: { mirek: 366 }, dynamics },
      off: { on: { on: false }, dimming: { brightness: 30 }, color: { xy: { x: 0.6, y: 0.3 } }, dynamics },
      dimmable: { on: { on: true }, dimming: { brightness: 70 }, dynamics },
    });
  });

  test("ends when the bridge fails in the middle of a step, and still puts every lamp back", async () => {
    const lamps = ["light-a", "light-b"].map((id) => ({ ...counter, id }));
    const { clock, sent, log, engine, session } = rig(({ id, body, at }) => (id === "light-a" && at === 900 && body.dimming.brightness === 82 ? refuses() : "{}"));
    await engine.start(session, { ...house, lights: lamps, rooms: [{ ...kitchen, lightIds: ["light-a", "light-b"] }] }, "Kitchen", "breathe");
    await clock.advance(60_000);
    expect(engine.status()).toBeNull();
    expect(sent.slice(-2).map(({ id, body }) => [id, body.dimming.brightness])).toEqual([["light-a", 70], ["light-b", 70]]);
    expect(sent).toHaveLength(6);
    expect(log).toEqual(["effect breathe ended: bridge did not answer"]);
  });

  test("ends without an unhandled error when the bridge stops answering", async () => {
    const { clock, log, engine, session } = rig(refuses);
    await engine.start(session, house, "Kitchen", "breathe");
    await clock.advance(0);
    expect(await engine.stop()).toEqual({ status: "idle", warnings: [] });
    expect(log).toEqual(["effect breathe ended: bridge did not answer"]);
  });
});

describe("an effect that cannot put its lamps back", () => {
  const three = ["light-a", "light-b", "light-c"].map((id) => ({ ...counter, id }));
  const wide: House = { ...house, lights: three, rooms: [{ ...kitchen, lightIds: three.map(({ id }) => id) }] };
  const isRestore = ({ body }: Sent) => body.dynamics.duration === 500;
  const warns = (text: string) => JSON.stringify({ errors: [{ description: text }] });

  async function stopped(answer: (write: Sent) => Promise<string> | string, at: House = wide) {
    const { clock, sent, log, engine, session } = rig(answer);
    await engine.start(session, at, "Kitchen", "breathe");
    await clock.advance(100);
    return { result: await engine.stop(), restored: sent.filter(isRestore).map(({ id }) => id), log };
  }

  test("says which problem each lamp had, and still puts the others back", async () => {
    const { result, restored, log } = await stopped((write) => {
      if (!isRestore(write) || write.id === "light-c") return "{}";
      return write.id === "light-a" ? refuses() : warns("light-b may not have followed");
    });
    expect(result).toEqual({ status: "stopped", warnings: ["bridge did not answer", "light-b may not have followed"] });
    expect(restored).toEqual(["light-a", "light-b", "light-c"]);
    expect(log).toEqual(["effect breathe ended: bridge did not answer; light-b may not have followed"]);
  });

  test("says it once when the bridge stops answering during the restore", async () => {
    const { result, log } = await stopped((write) => (isRestore(write) ? refuses() : "{}"));
    expect(result.warnings).toEqual(["bridge did not answer"]);
    expect(log).toEqual(["effect breathe ended: bridge did not answer"]);
  });

  test("says nothing about a lamp that was silent before the effect", async () => {
    const silent = { ...wide, lights: three.map((light) => ({ ...light, reachable: light.id !== "light-b" })) };
    const { result, log } = await stopped(({ id }) => (id === "light-b" ? warns("light-b may not have followed") : "{}"), silent);
    expect([result.warnings, log]).toEqual([[], []]);
  });

  test("fails for whoever waits for it", async () => {
    const { clock, log, engine, session } = rig((write) => (isRestore(write) ? warns("Counter may not have followed") : "{}"));
    await engine.start(session, house, "Kitchen", "breathe");
    const waiting = engine.finish().then(() => "finished", (error: Error) => error.message);
    await clock.advance(60_000);
    expect(await waiting).toBe("Counter may not have followed");
    expect(log).toEqual([]);
  });
});

describe("waiting for an effect", () => {
  test("ends once its lamps are back", async () => {
    const order: string[] = [];
    const answered = Promise.withResolvers<string>();
    const { clock, engine, session } = rig(({ body }) => (body.dimming.brightness === 70 ? answered.promise : "{}"));
    await engine.start(session, house, "Kitchen", "breathe");
    const waiting = engine.finish().then(() => order.push("wait is over"));
    void engine.stop();
    await clock.advance(1_000);
    order.push("lamp is back");
    answered.resolve("{}");
    await waiting;
    expect(order).toEqual(["lamp is back", "wait is over"]);
  });

  test("rejects with the reason when it fails, and nothing is logged", async () => {
    const { log, engine, session } = rig(refuses);
    await engine.start(session, house, "Kitchen", "breathe");
    await expect(engine.finish()).rejects.toThrow("bridge did not answer");
    expect(log).toEqual([]);
  });

  test("ends at once when none is running", async () => {
    expect(await rig().engine.finish()).toBeUndefined();
  });
});
