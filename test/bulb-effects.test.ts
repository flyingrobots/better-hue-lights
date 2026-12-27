import { describe, expect, test } from "bun:test";
import type { HouseLight } from "../web/src/lib/api.ts";
import { effectLabel, lampBulbEffects, roomBulbEffects } from "../web/src/lib/bulb-effects.ts";
import { createPageRig, pageHouse, type PageRig } from "./support/page-server.ts";

const [base] = pageHouse().lights;
if (base === undefined) throw new Error("the made-up house has no lamp");
const lamp = (effects: string[], activeEffect: string | null = null, over: Partial<HouseLight> = {}): HouseLight => ({ ...base, effects, activeEffect, ...over });

describe("the bulb effects of a room", () => {
  test("are those of all its lamps, each once, in the order of the bulbs", () => {
    expect(roomBulbEffects([lamp(["candle", "fire"]), lamp([]), lamp(["candle", "fire", "opal"])])?.effects.map(({ name }) => name)).toEqual(["candle", "fire", "opal"]);
  });

  test("are absent when no lamp has any, or none of those answers", () => {
    expect(roomBulbEffects([])).toBeNull();
    expect(roomBulbEffects([lamp([])])).toBeNull();
    expect(roomBulbEffects([lamp(["candle"], null, { reachable: false }), lamp([])])).toBeNull();
  });

  const active = (...lamps: HouseLight[]) => {
    const row = roomBulbEffects(lamps);
    return [row?.effects.filter((effect) => effect.active).map(({ name }) => name), row?.off];
  };

  test.each<[string, HouseLight[], [string[], boolean]]>([
    ["every lamp that has it runs it", [lamp(["candle", "opal"], "candle"), lamp(["candle"], "candle"), lamp([])], [["candle"], false]],
    ["only the lamps without it do something else", [lamp(["candle", "opal"], "opal"), lamp(["candle"])], [["opal"], false]],
    ["one of its lamps does not run it", [lamp(["candle"], "candle"), lamp(["candle"])], [[], false]],
    ["a silent lamp does not run it", [lamp(["candle"], "candle"), lamp(["candle"], null, { reachable: false })], [["candle"], false]],
    ["only a silent lamp runs it", [lamp(["candle"]), lamp(["candle"], "candle", { reachable: false })], [[], true]],
    ["no lamp runs any", [lamp(["candle"]), lamp(["candle"])], [[], true]],
  ])("show the right chips when %s", (_name, lamps, expected) => {
    expect(active(...lamps)).toEqual(expected);
  });

  test("of one lamp are there also while it does not answer", () => {
    expect(lampBulbEffects(lamp(["candle", "fire"], "fire", { reachable: false }))).toEqual({ effects: [{ name: "candle", active: false }, { name: "fire", active: true }], off: false });
    expect(lampBulbEffects(lamp(["candle"])).off).toBe(true);
  });

  test.each([
    ["candle", "Candle"],
    ["slow_glow", "Slow glow"],
  ])("%s is called %s", (name, label) => {
    expect(effectLabel(name)).toBe(label);
  });
});

describe("a bulb effect chip", () => {
  /** The kitchen of the made-up house, where the sink lamp has effects and the table lamp has not. */
  function rigWithEffects(over: Partial<HouseLight> = {}): PageRig {
    const rig = createPageRig();
    const house = rig.server();
    rig.control.store.accept({ ...house, revision: 2, lights: house.lights.map((light) => (light.id === "sink" ? { ...light, effects: ["candle"], ...over } : light)) });
    return rig;
  }
  const sink = (rig: PageRig): HouseLight => {
    const light = rig.control.store.house.value?.lights.find(({ id }) => id === "sink");
    if (light === undefined) throw new Error("the house has no sink");
    return light;
  };

  test("starts the effect at the lamp's own level, turns the lamp on, and shows at once", async () => {
    const rig = rigWithEffects({ on: false, brightness: 45 });
    const done = rig.control.setLightEffect(sink(rig), "candle");
    await rig.settle();
    expect(sink(rig)).toMatchObject({ on: true, brightness: 45, activeEffect: "candle" });
    rig.open()[0]?.answer();
    await done;
    expect(rig.requests.map(({ call }) => call)).toEqual(["light sink"]);
    expect(rig.server().lights[0]).toMatchObject({ on: true, brightness: 45, activeEffect: "candle" });
  });

  // Each step of a server effect sets a brightness, and the bulb would stay at that one.
  test("waits for a running server effect to end, and keeps the level from before it", async () => {
    const rig = rigWithEffects();
    const kitchen = rig.control.store.rooms.value.find(({ id }) => id === "kitchen");
    if (kitchen === undefined) throw new Error("the house has no kitchen");
    void rig.control.moving.startEffect(kitchen, "breathe");
    rig.connect();
    rig.open()[0]?.answer();
    await rig.settle();
    for (const read of rig.messages.splice(0)) read();
    expect(sink(rig).brightness).toBe(5);
    const done = rig.control.setLightEffect(sink(rig), "candle");
    await rig.settle();
    rig.open()[0]?.answer();
    await rig.settle();
    rig.open()[0]?.answer();
    await done;
    expect(rig.requests.map(({ call }) => call)).toEqual(["start breathe", "stop effect", "light sink"]);
    expect(rig.server().lights[0]?.brightness).toBe(70);
  });

  test("Off ends the effect and leaves the lamp's power and level", async () => {
    const rig = rigWithEffects({ on: false, brightness: 45, activeEffect: "candle" });
    void rig.control.setLightEffect(sink(rig), "no_effect");
    await rig.settle();
    expect(sink(rig)).toMatchObject({ on: false, brightness: 45, activeEffect: null });
  });

  test("for a room asks once, and goes back when the server refuses", async () => {
    const rig = rigWithEffects();
    const room = rig.control.store.rooms.value.find(({ id }) => id === "kitchen");
    if (room === undefined) throw new Error("the house has no kitchen");
    const done = rig.control.setRoomEffect(room, "candle");
    expect(sink(rig).activeEffect).toBe("candle");
    expect(rig.requests.map(({ call }) => call)).toEqual(["room kitchen effect candle"]);
    rig.open()[0]?.refuse("no answer");
    await done;
    expect(sink(rig).activeEffect).toBeNull();
    expect(rig.told).toHaveLength(1);
  });
});
