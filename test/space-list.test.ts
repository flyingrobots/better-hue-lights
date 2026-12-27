import { describe, expect, test } from "bun:test";
import type { Space } from "../web/src/lib/api.ts";
import { createSpaceList, type SpaceListApi } from "../web/src/lib/space-list.ts";
import { createSpaceTaps } from "../web/src/lib/space-taps.ts";
import { createPageRig, pageHouse, type PageRig } from "./support/page-server.ts";

const OFF: Space = { id: "off", title: "All off", detail: "", actions: [{ home: true, on: false }] };
const AWAKE: Space = { id: "awake", title: "Awake", detail: "", actions: [{ home: true, on: true, brightness: 100 }] };

/** The Spaces page on the made-up server. `offer` is what that server says can be undone. */
function createTapRig() {
  const rig = createPageRig();
  /** Messages with an Undo button that are on screen, by the space they name. */
  const messages: Array<{ title: string; undo: () => void }> = [];
  const server = { offer: null as { title: string } | null };
  const api: SpaceListApi = {
    fetchSpaces: async () => ({ spaces: [OFF, AWAKE], canUndoSpace: server.offer }),
    saveSpace: async () => [OFF, AWAKE],
    deleteSpace: async () => [OFF],
  };
  const list = createSpaceList(api, { failed: (title) => void rig.told.push(title), warned: () => undefined });
  const taps = createSpaceTaps(rig.control, list, (title, undo) => {
    const message = { title, undo };
    messages.push(message);
    return () => void messages.splice(messages.indexOf(message), 1);
  });
  async function tap(space: Space): Promise<void> {
    const done = taps.choose(space);
    server.offer = { title: space.title };
    rig.open()[0]?.answer();
    await done;
  }
  async function undone(): Promise<void> {
    server.offer = null;
    rig.open()[0]?.answer();
    await rig.settle();
  }
  return { rig, list, taps, server, tap, undone, titles: () => messages.map(({ title }) => title), messages };
}

const levels = (rig: PageRig): unknown => rig.control.store.house.value?.lights.map(({ on, brightness }) => [on, brightness]);

describe("the Undo of a space", () => {
  test("is offered in a message and on the page once the space is applied", async () => {
    const page = createTapRig();
    const done = page.taps.choose(OFF);
    expect([page.titles(), page.list.undoable.value]).toEqual([[], null]);
    page.server.offer = { title: "All off" };
    page.rig.open()[0]?.answer();
    await done;
    expect([page.titles(), page.list.undoable.value]).toEqual([["All off"], { title: "All off" }]);
  });

  test("pressed in the message shows the old house at once, and takes both offers away", async () => {
    const page = createTapRig();
    await page.tap(OFF);
    page.messages[0]?.undo();
    // No time passes, so whatever keeps a finished space on screen would still show it.
    await page.undone();
    expect(levels(page.rig)).toEqual(pageHouse().lights.map(({ on, brightness }) => [on, brightness]));
    expect([page.titles(), page.list.undoable.value]).toEqual([[], null]);
  });

  test("pressed on the page takes the message away too", async () => {
    const page = createTapRig();
    await page.tap(OFF);
    expect(page.titles()).toEqual(["All off"]);
    void page.taps.undo();
    await page.undone();
    expect(page.titles()).toEqual([]);
  });

  test("names only the last space", async () => {
    const page = createTapRig();
    await page.tap(OFF);
    await page.tap(AWAKE);
    expect(page.titles()).toEqual(["Awake"]);
  });

  test("stays in reach while another change is under way", async () => {
    const page = createTapRig();
    await page.tap(OFF);
    void page.rig.control.runCommand("dim");
    await page.taps.undo();
    expect(page.rig.open().map(({ call }) => call)).toEqual(["command dim"]);
    expect([page.titles(), page.list.undoable.value]).toEqual([["All off"], { title: "All off" }]);
  });

  test("stays in reach when it fails, and the failure is told", async () => {
    const page = createTapRig();
    await page.tap(OFF);
    const done = page.taps.undo();
    page.rig.open()[0]?.refuse("bridge returned HTTP 503");
    await done;
    expect([page.titles(), page.rig.told]).toEqual([["All off"], ["Could not update the lights: bridge returned HTTP 503"]]);
  });

  test("goes when the server no longer has it, such as after a restart", async () => {
    const page = createTapRig();
    await page.tap(OFF);
    page.server.offer = null;
    const done = page.taps.undo();
    page.rig.open()[0]?.refuse("nothing to undo");
    await done;
    expect([page.titles(), page.list.undoable.value]).toEqual([[], null]);
  });

  test("a space that fails is offered on the page only if the server can undo it, and in no message", async () => {
    const page = createTapRig();
    const done = page.taps.choose(OFF);
    page.server.offer = { title: "All off" };
    page.rig.open()[0]?.refuse("bridge returned HTTP 503");
    await done;
    expect([page.titles(), page.list.undoable.value]).toEqual([[], { title: "All off" }]);
  });
});
