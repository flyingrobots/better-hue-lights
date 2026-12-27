import { describe, expect, test } from "bun:test";
import { planAnimation } from "../src/animate.ts";
import type { HouseLight } from "../src/house.ts";

const kitchen: HouseLight[] = [
  { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 80, color: false, xy: null, mirek: 280, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "white_ambiance", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true },
  { id: "light-b", name: "Table", roomName: "Kitchen", on: true, brightness: 60, color: true, xy: { x: 0.4, y: 0.3 }, mirek: null, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true },
];

describe("room animations", () => {
  test("breathe writes a dim step and a bright step for every light", () => {
    const steps = planAnimation("breathe", kitchen, 2);
    expect(steps.length).toBe(2);
    expect(steps[0]?.map((write) => write.lightId)).toEqual(["light-a", "light-b"]);
    const first = steps[0]?.[0]?.brightness;
    const second = steps[1]?.[0]?.brightness;
    expect(first).not.toBe(second);
  });

  test("chase lights one lamp at a time", () => {
    const steps = planAnimation("chase", kitchen, 2);
    const lit = steps.map((step) => step.filter((write) => (write.brightness ?? 0) > 50).map((write) => write.lightId));
    expect(lit).toEqual([["light-a"], ["light-b"]]);
  });
});
