import { describe, expect, test } from "bun:test";
import { writeLight, writeRoom } from "../src/light-write.ts";
import { createLampOwner } from "../src/lamp-owner.ts";
import { messageOf } from "../src/lamp-restore.ts";
import type { SpatialSettings } from "../src/spatial-engine.ts";
import { runUntil } from "./support/clock.ts";
import { createSpatialRig, MIXED_AREA, type SpatialRig } from "./support/spatial-bridge.ts";

const wave = (stage: string): SpatialSettings => ({ stage, shader: "wave", speed: 1, intensity: 1 });
const lampsOf = (rig: SpatialRig) => structuredClone(rig.lamps);
const dim = (rig: SpatialRig, id: string, brightness: number) => rig.owner.write([id], () => writeLight(rig.session, id, { brightness }));

describe("who may move a lamp", () => {
  test("a pattern that starts during an effect waits for its lamps, and gives back the light from before both", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    await rig.owner.startEffect(rig.session, "Living room", "ember");
    await rig.clock.advance(1_000);
    await rig.owner.startPattern(rig.session, wave("room-living"));
    expect([rig.owner.effects.status(), rig.owner.spatial.status()?.stageId]).toEqual([null, "room-living"]);
    await rig.clock.advance(1_000);
    await rig.owner.stopPattern();
    expect(rig.lamps).toEqual(before);
  });

  test("an effect that starts during a pattern does the same", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    await rig.owner.startPattern(rig.session, wave("room-living"));
    await rig.clock.advance(1_000);
    await rig.owner.startEffect(rig.session, "Living room", "ember");
    expect([rig.owner.spatial.status(), rig.owner.effects.status()?.animation]).toEqual([null, "ember"]);
    await rig.clock.advance(1_000);
    await rig.owner.stopEffect();
    expect(rig.lamps).toEqual(before);
  });

  test("a stream ends the effect on its lamps", async () => {
    const rig = createSpatialRig();
    await rig.owner.startEffect(rig.session, "Kitchen", "ember");
    await rig.owner.startStream(rig.session, MIXED_AREA, []);
    expect([rig.owner.effects.status(), rig.owner.stream.status()?.areaId]).toEqual([null, MIXED_AREA]);
    expect(await rig.owner.stopStream()).toEqual({ status: "stopped", warnings: [] });
  });

  // Both are asked for in the same moment. Oracle: the write came first, so the effect goes back to it.
  test("an effect remembers a write that is still on its way", async () => {
    const rig = createSpatialRig({ writeMs: 30 });
    const writing = dim(rig, "lamp-a", 12);
    const starting = rig.owner.startEffect(rig.session, "Living room", "ember");
    await rig.clock.advance(2_000);
    await Promise.all([writing, starting]);
    void rig.owner.stopEffect();
    await rig.clock.advance(100);
    expect(rig.lamps["lamp-a"]?.brightness).toBe(12);
  });

  test("a write asked for just after an effect ends it, and lasts", async () => {
    const rig = createSpatialRig({ writeMs: 30 });
    void rig.owner.startEffect(rig.session, "Living room", "ember");
    void dim(rig, "lamp-a", 12);
    await rig.clock.advance(60_000);
    expect(rig.owner.effects.status()).toBeNull();
    expect(rig.lamps["lamp-a"]?.brightness).toBe(12);
  });

  test("a write waits for the lamps of an effect that one in another room has just replaced", async () => {
    const rig = createSpatialRig({ writeMs: 30 });
    void rig.owner.startEffect(rig.session, "Living room", "ember");
    await rig.clock.advance(1_000);
    void rig.owner.startEffect(rig.session, "Kitchen", "ember");
    void dim(rig, "lamp-a", 12);
    await rig.clock.advance(1_000);
    expect(rig.lamps["lamp-a"]?.brightness).toBe(12);
    expect(rig.owner.effects.status()?.room).toBe("Kitchen");
  });

  test("a stop asked for just after a start stops it", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    void rig.owner.startEffect(rig.session, "Living room", "ember");
    expect(await rig.owner.stopMotion()).toEqual({ status: "stopped", warnings: [] });
    expect(rig.lamps).toEqual(before);
  });

  test("writes to the same lamp are done in the order they were asked for, whatever the first has to end", async () => {
    const rig = createSpatialRig({ writeMs: 30 });
    const house = await rig.session.snapshot();
    void rig.owner.startEffect(rig.session, "Kitchen", "ember");
    await rig.clock.advance(1_000);
    // The zone shares its last lamp with the kitchen, so this write waits for the effect. The second one has nothing to end.
    void rig.owner.write(["lamp-a", "lamp-b", "lamp-d"], () => writeRoom(rig.session, house, "zone-both", { brightness: 80 }));
    void dim(rig, "lamp-a", 12);
    await rig.clock.advance(1_000);
    expect([rig.lamps["lamp-a"]?.brightness, rig.lamps["lamp-b"]?.brightness]).toEqual([12, 80]);
  });

  test.each([["everything, then one lamp", "all", ["lamp-a"]], ["one lamp, then everything", ["lamp-a"], "all"]] as const)("writes to %s keep their order", async (_name, first, second) => {
    const { owner } = createSpatialRig();
    const order: string[] = [];
    const slow = Promise.withResolvers<void>();
    const both = [owner.write(first, () => slow.promise.then(() => [String(order.push("first"))])), owner.write(second, async () => [String(order.push("second"))])];
    await owner.stopMotion();
    slow.resolve();
    await Promise.all(both);
    expect(order).toEqual(["first", "second"]);
  });

  test("a write in one room does not wait for a write in another", async () => {
    const rig = createSpatialRig();
    const stuck = Promise.withResolvers<string[]>();
    const first = rig.owner.write(["lamp-a"], () => stuck.promise);
    await dim(rig, "lamp-d", 12);
    expect(rig.lamps["lamp-d"]?.brightness).toBe(12);
    stuck.resolve([]);
    await first;
  });

  test.each(["effect", "pattern"] as const)("a write that ends the %s passes on what went wrong with its lamps, once", async (kind) => {
    const rig = createSpatialRig();
    if (kind === "effect") await rig.owner.startEffect(rig.session, "Living room", "ember");
    else await rig.owner.startPattern(rig.session, wave("room-living"));
    await rig.clock.advance(100);
    rig.trouble["lamp-b"] = "warns";
    rig.trouble["lamp-a"] = "warns";
    expect(await dim(rig, "lamp-a", 12)).toEqual(["lamp-a may not have followed", "lamp-b may not have followed"]);
  });

  test("a write that fails holds up nothing after it", async () => {
    const rig = createSpatialRig();
    await expect(rig.owner.write(["lamp-a"], () => Promise.reject(new Error("bridge returned HTTP 503")))).rejects.toThrow("503");
    expect((await rig.owner.startEffect(rig.session, "Living room", "ember")).status).toBe("started");
    await expect(rig.owner.startPattern(rig.session, wave("attic"))).rejects.toThrow("no floorplan");
    await dim(rig, "lamp-a", 12);
    expect(rig.lamps["lamp-a"]?.brightness).toBe(12);
  });

  test("an effect in a room that does not exist ends neither the pattern nor the effect", async () => {
    const rig = createSpatialRig();
    await rig.owner.startPattern(rig.session, wave("room-living"));
    await expect(rig.owner.startEffect(rig.session, "Garage", "ember")).rejects.toThrow("Garage");
    expect(rig.owner.spatial.status()?.stageId).toBe("room-living");
    await rig.owner.startEffect(rig.session, "Kitchen", "ember");
    await expect(rig.owner.startEffect(rig.session, "Garage", "tide")).rejects.toThrow("Garage");
    expect(rig.owner.effects.status()?.animation).toBe("ember");
  });

  test("a stream ends even when its pattern cannot be stopped", async () => {
    const rig = createSpatialRig();
    await rig.entertainment.start(rig.session, MIXED_AREA);
    const stuck = { ...rig.engine, stop: () => Promise.reject(new Error("bridge is away")) };
    const owner = createLampOwner({ effects: rig.effects, entertainment: rig.entertainment, spatial: stuck, signals: rig.signals });
    await expect(owner.stopStream()).rejects.toThrow("bridge is away");
    expect(rig.entertainment.status()).toBeNull();
  });
});

describe("a signal and everything else that moves a lamp", () => {
  const signal = (rig: SpatialRig, target: string) => rig.owner.signal(rig.session, { target });
  /** Lets both finish, on a clock that only moves here. */
  async function settle<T>(rig: SpatialRig, work: Promise<T>): Promise<T> {
    await runUntil(rig.clock, work);
    return work;
  }

  test.each([
    ["its brightness", { brightness: 12 }, { on: true, brightness: 12, xy: { x: 0.5, y: 0.4 } }],
    ["off", { on: false }, { on: false, brightness: 70, xy: { x: 0.5, y: 0.4 } }],
    ["its color", { xy: { x: 0.2, y: 0.3 } }, { on: true, brightness: 70, xy: { x: 0.2, y: 0.3 } }],
  ])("a write to %s in the middle of a signal ends it, lands last, and leaves nothing of the signal behind", async (_name, patch, after) => {
    const rig = createSpatialRig({ writeMs: 20 });
    const signalling = signal(rig, "lamp-a");
    await rig.clock.advance(700);
    await settle(rig, rig.owner.write(["lamp-a"], () => writeLight(rig.session, "lamp-a", patch)));
    const written = rig.writes.length;
    await rig.clock.advance(10_000);
    expect(rig.writes).toHaveLength(written);
    expect(rig.lamps["lamp-a"]).toEqual(after);
    expect((await signalling).status).toBe("cancelled");
  });

  test("a write to one lamp gives the whole signaling room its light back", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    void signal(rig, "Living room");
    await rig.clock.advance(700);
    await settle(rig, dim(rig, "lamp-a", 12));
    await rig.clock.advance(10_000);
    expect(rig.lamps).toEqual({ ...before, "lamp-a": { ...before["lamp-a"]!, brightness: 12 } });
  });

  test("a write to another lamp does not disturb it, and does not wait for it", async () => {
    const rig = createSpatialRig();
    const signalling = signal(rig, "lamp-a");
    await rig.clock.advance(100);
    await dim(rig, "lamp-d", 12);
    expect(rig.clock.now()).toBe(100);
    expect((await settle(rig, signalling)).status).toBe("done");
  });

  test("an effect ends the signal in its room, and remembers the light from before it", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    const signalling = signal(rig, "lamp-a");
    await rig.clock.advance(700);
    await settle(rig, rig.owner.startEffect(rig.session, "Living room", "ember"));
    expect((await signalling).status).toBe("cancelled");
    await rig.owner.stopEffect();
    expect(rig.lamps).toEqual(before);
  });

  test("an effect in another room leaves it alone", async () => {
    const rig = createSpatialRig();
    const signalling = signal(rig, "lamp-a");
    await rig.clock.advance(100);
    await settle(rig, rig.owner.startEffect(rig.session, "Kitchen", "ember"));
    expect((await settle(rig, signalling)).status).toBe("done");
  });

  test("a pattern ends it, and remembers the light from before it", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    const signalling = signal(rig, "lamp-a");
    await rig.clock.advance(700);
    await settle(rig, rig.owner.startPattern(rig.session, wave("room-living")));
    expect((await signalling).status).toBe("cancelled");
    await rig.owner.stopPattern();
    expect(rig.lamps).toEqual(before);
  });

  test("a stream ends it", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    const signalling = signal(rig, "lamp-a");
    await rig.clock.advance(700);
    await settle(rig, rig.owner.startStream(rig.session, MIXED_AREA, []));
    expect((await signalling).status).toBe("cancelled");
    expect(rig.lamps).toEqual(before);
  });

  test("a stop of whatever moves ends it", async () => {
    const rig = createSpatialRig();
    const before = lampsOf(rig);
    void signal(rig, "lamp-a");
    await rig.clock.advance(700);
    expect(await rig.owner.stopMotion()).toEqual({ status: "stopped", warnings: [] });
    expect(rig.lamps).toEqual(before);
  });

  test.each([
    ["an effect", (rig: SpatialRig) => rig.owner.startEffect(rig.session, "Living room", "ember"), "ember is running in Living room"],
    ["a pattern", (rig: SpatialRig) => rig.owner.startPattern(rig.session, wave("room-living")), "wave is running in Living room"],
    ["a stream", (rig: SpatialRig) => rig.owner.startStream(rig.session, MIXED_AREA, []), "Music area is streaming"],
  ])("a signal is refused on the lamps of %s, which goes on", async (_name, start, reason) => {
    const rig = createSpatialRig();
    await start(rig);
    const refused = settle(rig, signal(rig, "lamp-a")).then(() => "it was not refused", messageOf);
    expect(await refused).toBe(`${reason}, and a signal does not interrupt it`);
    expect([rig.owner.effects.status(), rig.owner.spatial.status(), rig.owner.stream.status()].filter((status) => status !== null)).toHaveLength(1);
  });

  test("a signal elsewhere is not refused", async () => {
    const rig = createSpatialRig();
    await rig.owner.startEffect(rig.session, "Kitchen", "ember");
    expect((await settle(rig, signal(rig, "lamp-a"))).status).toBe("done");
    expect(rig.owner.effects.status()?.room).toBe("Kitchen");
  });

  test("a signal asked for just after an effect was stopped waits for its lamps", async () => {
    const rig = createSpatialRig({ writeMs: 30 });
    const before = lampsOf(rig);
    void rig.owner.startEffect(rig.session, "Living room", "ember");
    await rig.clock.advance(1_000);
    void rig.effects.stop();
    await settle(rig, signal(rig, "lamp-a"));
    expect(rig.lamps).toEqual(before);
  });

  test("a signal asked for just after a write goes back to what was written", async () => {
    const rig = createSpatialRig({ writeMs: 30 });
    void dim(rig, "lamp-a", 12);
    await settle(rig, signal(rig, "lamp-a"));
    expect(rig.lamps["lamp-a"]?.brightness).toBe(12);
  });
});

/** Mulberry32, so that a failure names the order that caused it. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return (sides) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % sides;
  };
}

// Oracle: a second house that hears only the writes, in the order they were asked for.
test("random orders of effects, patterns, signals, writes and stops leave the last write or the original light", async () => {
  let signalled = 0;
  for (let seed = 0; seed < 100; seed += 1) {
    const roll = dice(seed);
    const rig = createSpatialRig({ writeMs: roll(3) * 20 });
    const oracle = createSpatialRig();
    const house = await oracle.session.snapshot();
    const history: string[] = [];
    const pending: Array<Promise<unknown>> = [];
    for (let turn = 0; turn < 12; turn += 1) {
      const kind = roll(7);
      if (kind === 0) {
        const room = ["Living room", "Kitchen", "Both"][roll(3)]!;
        history.push(`effect in ${room}`);
        pending.push(rig.owner.startEffect(rig.session, room, (["ember", "aurora", "tide"] as const)[roll(3)]!));
      } else if (kind === 1) {
        const stage = ["room-living", "zone-both", MIXED_AREA][roll(3)]!;
        history.push(`pattern in ${stage}`);
        pending.push(rig.owner.startPattern(rig.session, wave(stage)));
      } else if (kind === 2) {
        history.push("stop");
        pending.push(rig.owner.stopMotion());
      } else if (kind === 6) {
        const target = ["Living room", "Both", "lamp-a", "lamp-d"][roll(4)]!;
        history.push(`signal on ${target}`);
        // Refused while an effect or a pattern has the lamps.
        pending.push(rig.owner.signal(rig.session, { target, pulses: 1 + roll(3) }).then(({ status }) => void (signalled += status === "done" ? 1 : 0), () => undefined));
      } else if (kind === 3) {
        const roomId = ["room-living", "room-kitchen", "zone-both"][roll(3)]!;
        const patch = [{ on: false }, { on: true }, { brightness: 1 + roll(99) }, { mirek: 200 + roll(200) }][roll(4)]!;
        history.push(`${roomId} ${JSON.stringify(patch)}`);
        const lightIds = house.rooms.find(({ id }) => id === roomId)!.lightIds;
        pending.push(rig.owner.write(lightIds, () => writeRoom(rig.session, house, roomId, patch)));
        await writeRoom(oracle.session, house, roomId, patch);
      } else {
        const id = ["lamp-a", "lamp-b", "lamp-c", "lamp-d"][roll(4)]!;
        const patch = [{ on: false }, { brightness: 1 + roll(99) }, { on: true, xy: { x: roll(70) / 100, y: roll(70) / 100 } }][roll(3)]!;
        history.push(`${id} ${JSON.stringify(patch)}`);
        pending.push(rig.owner.write([id], () => writeLight(rig.session, id, patch)));
        await writeLight(oracle.session, id, patch);
      }
      // Half of the requests come in the same moment as the next one.
      if (roll(2) === 0) await rig.clock.advance(roll(4) * 500);
    }
    pending.push(rig.owner.stopMotion());
    let settled = false;
    void Promise.all(pending).finally(() => (settled = true));
    for (let wait = 0; !settled && wait < 200; wait += 1) await rig.clock.advance(100);
    expect(settled).toBe(true);
    expect({ seed, history, lamps: rig.lamps }).toEqual({ seed, history, lamps: oracle.lamps });
  }
  expect(signalled).toBeGreaterThan(20);
});
