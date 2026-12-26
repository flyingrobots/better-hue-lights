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
    rig.control.previews.apply("kitchen");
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
