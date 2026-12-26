import { describe, expect, test } from "bun:test";
import type { House } from "../web/src/lib/api.ts";
import { createPageRig, pageHouse, type PageRig } from "./support/page-server.ts";

function light(house: House | null, id: string) {
  const found = house?.lights.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`the house has no light ${id}`);
  return found;
}

function room(rig: PageRig, id: string) {
  const found = rig.control.store.rooms.value.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`the house has no room ${id}`);
  return found;
}

const shown = (rig: PageRig, id: string) => light(rig.control.store.house.value, id);

describe("a write from the page", () => {
  test("shows at once and stays when the server confirms it", async () => {
    const rig = createPageRig();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    expect([shown(rig, "sink").brightness, light(rig.server(), "sink").brightness]).toEqual([20, 70]);
    expect(rig.control.store.writing.value).toBe(true);

    rig.requests[0]?.answer();
    await rig.settle();
    expect(rig.control.store.house.value).toEqual(rig.server());
    expect([shown(rig, "sink").brightness, rig.control.store.writing.value]).toEqual([20, false]);
  });

  test("goes back to the confirmed house when the server refuses it, and says so", async () => {
    const rig = createPageRig();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    rig.requests[0]?.refuse("the bridge is busy");
    await rig.settle();
    expect(rig.control.store.house.value).toEqual(pageHouse());
    expect(rig.told).toEqual(["Could not update the lights: the bridge is busy"]);
    expect(rig.control.store.writing.value).toBe(false);
  });

  test("passes on what the bridge warned about", async () => {
    const rig = createPageRig();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    rig.requests[0]?.answer(["Sink is slow"]);
    await rig.settle();
    expect(rig.told).toEqual(["Sink is slow"]);
  });

  test("does not go back to an answer that is older than the live stream", async () => {
    const rig = createPageRig();
    rig.connect();
    rig.messages.shift()?.();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    void rig.control.dimRoom(room(rig, "bath"), 40);
    for (const request of rig.requests) request.arrive();
    for (const message of rig.messages.splice(0)) message();
    rig.requests[1]?.answer();
    rig.requests[0]?.answer();
    await rig.clock.advance(2_000);
    expect(light(rig.server(), "tub").brightness).toBe(40);
    expect(rig.control.store.house.value).toEqual(rig.server());
  });

  test("hides the steps the bridge still reports for a moment after it finished", async () => {
    const rig = createPageRig();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    rig.requests[0]?.answer();
    await rig.settle();
    const late = { ...light(rig.server(), "sink"), brightness: 45 };
    rig.control.store.feed.patch({ revision: 9, lights: [late], scenes: [] });
    expect(shown(rig, "sink").brightness).toBe(20);
    await rig.clock.advance(1_500);
    expect(shown(rig, "sink").brightness).toBe(45);
  });
});

describe("which write may start", () => {
  const during = (key: string): ((next: string) => boolean) => {
    const rig = createPageRig();
    rig.control.store.hold(key);
    return rig.control.store.blocked;
  };

  // The kitchen and the bath each lend one lamp to the zone downstairs.
  test.each([
    ["room:kitchen", { "room:kitchen": true, "room:bath": false, "room:downstairs": true, "light:sink": true, "light:tub": false, house: true, space: true }],
    ["room:downstairs", { "room:kitchen": true, "room:bath": true, "light:table": true, "light:sink": false }],
    ["light:table", { "light:table": true, "light:sink": false, "room:kitchen": true, "room:downstairs": true, "room:bath": false, house: true }],
    ["house", { "room:bath": true, "light:sink": true, house: true, space: true }],
    ["space", { "room:bath": true, "light:sink": true, house: true, space: true }],
  ])("while %s is written, only writes to other lamps may", (key, expected) => {
    const blocked = during(key);
    expect(Object.fromEntries(Object.keys(expected).map((next) => [next, blocked(next)]))).toEqual(expected);
  });

  test("a blocked write sends nothing", async () => {
    const rig = createPageRig();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    expect(await rig.control.store.write("light:sink", null, () => Promise.reject(new Error("must not be sent")))).toBe(false);
    expect([rig.requests.length, rig.told]).toEqual([1, []]);
  });

  test("letting go of one of two writes to the same lamps keeps the other", () => {
    const { store } = createPageRig().control;
    const first = store.hold("room:kitchen");
    const second = store.hold("room:kitchen");
    first.release();
    first.release();
    expect(store.blocked("room:kitchen")).toBe(true);
    second.release();
    expect(store.blocked("room:kitchen")).toBe(false);
  });

  test("a color drag keeps its own picker usable and other controls for its lamps waiting", async () => {
    const rig = createPageRig();
    const { store, colors } = rig.control;
    colors.move("light:table", { mirek: 300 });
    const table = shown(rig, "table");
    expect([store.lightPickerBusy(table), store.lightBusy(table), store.roomPickerBusy(room(rig, "downstairs"))]).toEqual([false, true, true]);

    colors.commit("light:table", { mirek: 320 });
    await rig.clock.advance(150);
    rig.requests.at(-1)?.answer();
    await rig.settle();
    expect([store.writing.value, light(rig.server(), "table").mirek]).toEqual([false, 320]);
  });
});

/** Numbers from 0 up to 1 that are the same for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

describe("any order of writes, answers and live messages", () => {
  const seeds = [...Array.from({ length: 300 }, (_, index) => index + 1), Date.now() % 1_000_000];

  test("ends at the house the server holds", async () => {
    const met = { refused: 0, overtaken: 0, blocked: 0, reconnected: 0 };
    for (const seed of seeds) {
      const random = randomFrom(seed);
      const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];
      const rig = createPageRig();
      rig.connect();
      for (let step = 0; step < 40; step += 1) {
        const sent = rig.requests.length;
        const target = pick(rig.control.store.rooms.value);
        const lamp = pick(rig.control.store.house.value?.lights ?? []);
        if (target === undefined || lamp === undefined) throw new Error("the house is empty");
        const level = 1 + Math.floor(random() * 100);
        const act = pick([
          () => void rig.control.dimRoom(target, level),
          () => void rig.control.dimLight(lamp, level),
          () => void rig.control.toggleLight(lamp),
          () => void rig.control.toggleRoom(target),
          () => rig.control.colors.move(`room:${target.id}`, { mirek: 200 + level }),
          () => rig.control.colors.commit(`room:${target.id}`, { mirek: 200 + level }),
        ]);
        const event = random();
        if (event < 0.4) {
          act?.();
          if (rig.requests.length === sent) met.blocked += 1;
        } else if (event < 0.55) pick(rig.open())?.arrive();
        else if (event < 0.75) {
          const open = rig.open();
          const next = pick(open);
          if (next !== open[0]) met.overtaken += 1;
          next?.answer();
        } else if (event < 0.8) {
          const next = pick(rig.open());
          if (next !== undefined) met.refused += 1;
          next?.refuse("no");
        } else if (event < 0.95) rig.messages.shift()?.();
        else {
          met.reconnected += 1;
          rig.disconnect();
          rig.connect();
        }
        await rig.clock.advance(Math.floor(random() * 200));
      }
      for (const id of ["kitchen", "bath", "downstairs"]) rig.control.colors.cancel(`room:${id}`);
      while (rig.open().length > 0 || rig.messages.length > 0) {
        rig.open()[0]?.answer();
        rig.messages.shift()?.();
        await rig.clock.advance(200);
      }
      await rig.clock.advance(2_000);
      expect({ seed, writing: rig.control.store.writing.value, house: rig.control.store.house.value }).toEqual({ seed, writing: false, house: rig.server() });
    }
    for (const count of Object.values(met)) expect(count).toBeGreaterThan(50);
  });
});
