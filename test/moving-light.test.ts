import { describe, expect, test } from "bun:test";
import type { HouseRoom } from "../web/src/lib/api.ts";
import { createPageRig, pageHouse, type PageRig } from "./support/page-server.ts";

function room(rig: PageRig, id: string): HouseRoom {
  const found = rig.control.store.rooms.value.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`the house has no room ${id}`);
  return found;
}

/** A page on which the server is running breathe in the kitchen. */
async function breathing(): Promise<PageRig> {
  const rig = createPageRig();
  void rig.control.moving.startEffect(room(rig, "kitchen"), "breathe");
  rig.open()[0]?.answer();
  await rig.settle();
  return rig;
}

const waitingFor = (rig: PageRig): string[] => rig.open().map(({ call }) => call);
const running = (rig: PageRig): string | null => rig.control.store.runningEffect.value?.animation ?? null;

describe("the Stop button of an effect", () => {
  test("gives back the light from before the effect", async () => {
    const rig = await breathing();
    expect([running(rig), rig.server().lights[0]?.brightness]).toEqual(["breathe", 5]);
    const stopped = rig.control.moving.stopEffect();
    rig.open()[0]?.answer();
    expect(await stopped).toBe(true);
    expect([running(rig), rig.control.store.house.value?.lights]).toEqual([null, pageHouse().lights]);
  });

  test("says so when a lamp did not go back", async () => {
    const rig = await breathing();
    const stopped = rig.control.moving.stopEffect();
    rig.open()[0]?.answer(["sink may not have followed"]);
    expect(await stopped).toBe(true);
    expect(rig.told).toEqual(["sink may not have followed"]);
  });

  test("is done with the answer, without waiting for the live stream to say so", async () => {
    const rig = await breathing();
    rig.connect();
    rig.messages.shift()?.();
    void rig.control.moving.stopEffect();
    rig.open()[0]?.answer();
    await rig.settle();
    expect([rig.messages.length > 0, running(rig)]).toEqual([true, null]);
  });

  test("works while a write to the same lamps has no answer yet", async () => {
    const rig = await breathing();
    void rig.control.dimRoom(room(rig, "kitchen"), 20);
    const stopped = rig.control.moving.stopEffect();
    expect(waitingFor(rig)).toEqual(["room kitchen", "stop effect"]);

    rig.open()[1]?.answer();
    expect(await stopped).toBe(true);
    expect(running(rig)).toBe(null);
    expect(rig.control.store.roomBusy(room(rig, "kitchen"))).toBe(true);
    rig.open()[0]?.answer();
    await rig.settle();
    expect(rig.control.store.writing.value).toBe(false);
  });

  test("works while a color is dragged", async () => {
    const rig = await breathing();
    rig.control.colors.move("room:kitchen", { mirek: 300 });
    void rig.control.moving.stopEffect();
    expect(waitingFor(rig)).toEqual(["stop effect"]);
  });

  test("sends one request when it is pressed twice", async () => {
    const rig = await breathing();
    const presses = [rig.control.moving.stopEffect(), rig.control.moving.stopEffect()];
    expect(waitingFor(rig)).toEqual(["stop effect"]);
    rig.open()[0]?.answer();
    expect(await Promise.all(presses)).toEqual([true, true]);
  });

  test("says so when the server refuses, and can be pressed again", async () => {
    const rig = await breathing();
    const stopped = rig.control.moving.stopEffect();
    rig.open()[0]?.refuse("no answer");
    expect(await stopped).toBe(false);
    expect([running(rig), rig.told]).toEqual(["breathe", ["Could not stop the effect: no answer"]]);
    void rig.control.moving.stopEffect();
    expect(waitingFor(rig)).toEqual(["stop effect"]);
  });
});
