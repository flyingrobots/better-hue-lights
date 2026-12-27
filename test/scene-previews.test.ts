import { describe, expect, test } from "bun:test";
import type { HouseRoom, HouseScene } from "../web/src/lib/api.ts";
import { createPageRig, pageHouse, type PageRig } from "./support/page-server.ts";

function kitchen(rig: PageRig): HouseRoom {
  const room = rig.control.store.rooms.value.find((candidate) => candidate.id === "kitchen");
  if (room === undefined) throw new Error("the house has no kitchen");
  return room;
}

function scene(rig: PageRig, id: string): HouseScene {
  const found = rig.server().scenes.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`the house has no scene ${id}`);
  return found;
}

async function answerAll(rig: PageRig): Promise<void> {
  await rig.settle();
  while (rig.open().length > 0) {
    rig.open()[0]?.answer();
    await rig.settle();
  }
}

const calls = (rig: PageRig): string[] => rig.requests.map(({ call }) => call);
const previewed = (rig: PageRig): string | null => rig.control.previews.stateOf("kitchen").previewSceneId;

describe("previewing a scene", () => {
  test("cancelling puts back the light from before the first of several previews", async () => {
    const rig = createPageRig();
    void rig.control.previews.preview(kitchen(rig), scene(rig, "relax"));
    await answerAll(rig);
    void rig.control.previews.preview(kitchen(rig), scene(rig, "read"));
    await answerAll(rig);
    expect([previewed(rig), rig.server().lights[0]?.brightness]).toEqual(["read", 33]);

    void rig.control.previews.revert("kitchen");
    await answerAll(rig);
    expect(calls(rig)).toEqual(["scene relax", "scene read", "restore kitchen"]);
    expect([previewed(rig), rig.server().lights]).toEqual([null, pageHouse().lights]);
  });

  test("applying keeps the scene and sends nothing more", async () => {
    const rig = createPageRig();
    void rig.control.previews.preview(kitchen(rig), scene(rig, "relax"));
    await answerAll(rig);
    void rig.control.previews.apply("kitchen", 0);
    expect(rig.control.previews.stateOf("kitchen")).toEqual({ activeSceneId: "relax", previewSceneId: null, snapshot: null });
    expect(calls(rig)).toEqual(["scene relax"]);
  });

  test("a scene the server refuses is not shown as previewed, and the room goes back", async () => {
    const rig = createPageRig();
    void rig.control.previews.preview(kitchen(rig), scene(rig, "relax"));
    await rig.settle();
    rig.open()[0]?.refuse("no such scene");
    await answerAll(rig);
    expect(calls(rig)).toEqual(["scene relax", "restore kitchen"]);
    expect([previewed(rig), rig.told]).toEqual([null, ["Could not preview that scene: no such scene"]]);
  });

  test("does nothing while another write to its lamps is unfinished", async () => {
    const rig = createPageRig();
    void rig.control.dimRoom(kitchen(rig), 20);
    void rig.control.previews.preview(kitchen(rig), scene(rig, "relax"));
    await answerAll(rig);
    expect([calls(rig), previewed(rig)]).toEqual([["room kitchen"], null]);
  });

  test("a preview during an effect goes back to the light from before the effect", async () => {
    const rig = createPageRig();
    void rig.control.moving.startEffect(kitchen(rig), "breathe");
    await answerAll(rig);
    void rig.control.previews.preview(kitchen(rig), scene(rig, "relax"));
    await answerAll(rig);
    void rig.control.previews.revert("kitchen");
    await answerAll(rig);
    expect(calls(rig)).toEqual(["start breathe", "stop effect", "scene relax", "restore kitchen"]);
    expect(rig.server().lights).toEqual(pageHouse().lights);
  });
});

describe("applying a scene with a fade", () => {
  async function previewing(rig: PageRig, id = "relax"): Promise<void> {
    void rig.control.previews.preview(kitchen(rig), scene(rig, id));
    await answerAll(rig);
  }

  // The preview has put the scene on the lamps already, so without the first step there would be nothing to fade.
  test("starts from the light before the preview, and then plays the scene over that time", async () => {
    const rig = createPageRig();
    await previewing(rig, "read");
    await previewing(rig);
    void rig.control.previews.apply("kitchen", 600_000);
    await rig.settle();
    expect(calls(rig)).toEqual(["scene read", "scene relax", "restore kitchen in 0 ms"]);
    rig.open()[0]?.answer(["sink may not have followed"]);
    await rig.settle();
    expect(rig.server().lights).toEqual(pageHouse().lights);
    expect(calls(rig).slice(3)).toEqual(["scene relax in 600000 ms"]);
    rig.open()[0]?.answer(["table may not have followed"]);
    await rig.settle();
    expect(rig.control.previews.stateOf("kitchen")).toEqual({ activeSceneId: "relax", previewSceneId: null, snapshot: null });
    expect(rig.told).toEqual(["sink may not have followed", "table may not have followed"]);
  });

  test("keeps the scene moving when it was set to move, and starts from a scene that moved before", async () => {
    const rig = createPageRig();
    void rig.control.previews.toggleDynamic(kitchen(rig), scene(rig, "read"));
    await answerAll(rig);
    await previewing(rig);
    void rig.control.previews.toggleDynamic(kitchen(rig), scene(rig, "relax"));
    await answerAll(rig);
    void rig.control.previews.apply("kitchen", 5_000);
    await answerAll(rig);
    expect(calls(rig)).toEqual(["scene read moving", "scene relax", "scene relax moving", "scene read moving in 0 ms", "scene relax moving in 5000 ms"]);
  });

  test("keeps the preview when the room cannot be put back first", async () => {
    const rig = createPageRig();
    await previewing(rig);
    void rig.control.previews.apply("kitchen", 5_000);
    await rig.settle();
    rig.open()[0]?.refuse("no answer");
    await answerAll(rig);
    expect([calls(rig), previewed(rig)]).toEqual([["scene relax", "restore kitchen in 0 ms"], "relax"]);
    expect(rig.told).toEqual(["Could not start the fade: no answer"]);
  });

  test("ends the preview when only the scene fails, because the room is back by then", async () => {
    const rig = createPageRig();
    await previewing(rig);
    void rig.control.previews.apply("kitchen", 5_000);
    await rig.settle();
    rig.open()[0]?.answer();
    await rig.settle();
    rig.open()[0]?.refuse("no answer");
    await answerAll(rig);
    expect(previewed(rig)).toBeNull();
    expect(rig.control.store.house.value?.lights).toEqual(pageHouse().lights);
    expect(rig.told).toEqual(["Could not start the fade: no answer"]);
  });

  test("waits for another write to its lamps, and no other write gets between its two steps", async () => {
    const rig = createPageRig();
    await previewing(rig);
    void rig.control.dimRoom(kitchen(rig), 20);
    void rig.control.previews.apply("kitchen", 5_000);
    await answerAll(rig);
    expect([calls(rig), previewed(rig)]).toEqual([["scene relax", "room kitchen"], "relax"]);
    void rig.control.previews.apply("kitchen", 5_000);
    await rig.settle();
    rig.open()[0]?.answer();
    await rig.settle();
    void rig.control.dimRoom(kitchen(rig), 20);
    await answerAll(rig);
    expect(calls(rig).slice(2)).toEqual(["restore kitchen in 0 ms", "scene relax in 5000 ms"]);
  });
});
