import { describe, expect, test } from "bun:test";
import type { HouseRoom } from "../web/src/lib/api.ts";
import { createPageRig, pageHouse, type PageRig } from "./support/page-server.ts";

function kitchen(rig: PageRig): HouseRoom {
  const room = rig.control.store.rooms.value.find((candidate) => candidate.id === "kitchen");
  if (room === undefined) throw new Error("the house has no kitchen");
  return room;
}

/** Presses the switch and lets the server do and answer everything that follows. */
async function press(rig: PageRig): Promise<void> {
  void rig.control.toggleRoom(kitchen(rig));
  await rig.settle();
  while (rig.open().length > 0) {
    rig.open()[0]?.answer();
    await rig.settle();
  }
}

const lightsOf = (house: { lights: Array<{ id: string }> } | null) => (house?.lights ?? []).filter(({ id }) => ["sink", "table"].includes(id));

describe("a room's switch", () => {
  test("turns the room off and back on to the light it had", async () => {
    const rig = createPageRig();
    await press(rig);
    expect(rig.server().lights.map(({ id, on }) => [id, on])).toEqual([["sink", false], ["table", false], ["mirror", true], ["tub", true]]);
    expect(Object.keys(rig.memory())).toEqual(["kitchen"]);

    await press(rig);
    expect(rig.requests.map(({ call }) => call)).toEqual(["room kitchen", "restore kitchen"]);
    expect(lightsOf(rig.server())).toEqual(lightsOf(pageHouse()));
    expect(rig.memory()).toEqual({});
  });

  test("gives a lamp back the bulb effect it ran", async () => {
    const rig = createPageRig();
    const started = rig.server();
    rig.control.store.accept({ ...started, revision: 2, lights: started.lights.map((light) => (light.id === "sink" ? { ...light, effects: ["candle"], activeEffect: "candle" } : light)) });
    await press(rig);
    expect(rig.memory().kitchen?.map(({ activeEffect }) => activeEffect)).toEqual(["candle", null]);
    await press(rig);
    expect(rig.server().lights.slice(0, 2).map(({ activeEffect }) => activeEffect)).toEqual(["candle", null]);
  });

  test("remembers the light from before a running effect, not one of its steps", async () => {
    const rig = createPageRig();
    void rig.control.moving.startEffect(kitchen(rig), "breathe");
    rig.open()[0]?.answer();
    await rig.settle();
    await press(rig);
    expect(rig.requests.map(({ call }) => call)).toEqual(["start breathe", "stop effect", "room kitchen"]);
    expect(rig.memory().kitchen?.map(({ brightness }) => brightness)).toEqual([70, 70]);
  });

  test("leaves the room on when the effect in it could not be stopped", async () => {
    const rig = createPageRig();
    void rig.control.moving.startEffect(kitchen(rig), "breathe");
    rig.open()[0]?.answer();
    await rig.settle();
    void rig.control.toggleRoom(kitchen(rig));
    rig.open()[0]?.refuse("no answer");
    await rig.settle();
    expect(rig.requests.map(({ call }) => call)).toEqual(["start breathe", "stop effect"]);
    expect([rig.memory(), rig.told.length]).toEqual([{}, 1]);
  });

  test("ignores what it remembers when the room's lamps have changed since", async () => {
    const rig = createPageRig();
    await press(rig);
    const house = rig.control.store.house.value;
    if (house === null) throw new Error("the page has no house");
    rig.control.store.accept({ ...house, revision: 90, rooms: house.rooms.map((room) => (room.id === "kitchen" ? { ...room, lightIds: ["sink"] } : room)) });
    await press(rig);
    expect(rig.requests.map(({ call }) => call)).toEqual(["room kitchen", "room kitchen"]);
  });
});
