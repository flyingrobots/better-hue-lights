import { expect, test } from "bun:test";
import { createRoomsView, type RoomsView } from "../web/src/lib/rooms-view.ts";
import { createSliderDrafts } from "../web/src/lib/slider-drafts.ts";
import { createPageRig, type PageRig } from "./support/page-server.ts";

/** The Rooms screen on the made-up house, with a scene of the kitchen on preview. */
async function previewing(): Promise<{ rig: PageRig; view: RoomsView; answerAll: () => Promise<void> }> {
  const rig = createPageRig();
  const view = createRoomsView(rig.control, {
    pins: { read: () => ({}), save: () => undefined },
    pickerStyle: { read: () => "sliders", save: () => undefined },
    lastRoom: { read: () => "kitchen", save: () => undefined },
    drafts: createSliderDrafts({ setTimer: rig.clock.setTimer, isWriting: () => false }),
  });
  view.reconcile();
  const answerAll = async (): Promise<void> => {
    await rig.settle();
    while (rig.open().length > 0) {
      rig.open()[0]?.answer();
      await rig.settle();
    }
  };
  void rig.control.previews.preview(view.room.value!, view.scenes.value[0]!);
  await answerAll();
  return { rig, view, answerAll };
}

// Otherwise the next Apply would take the lamps back and fade for half an hour, for somebody who did not ask for it.
test.each<[string, (view: RoomsView) => unknown, string[]]>([
  ["applied", (view) => view.applyPreview(), ["scene relax", "restore kitchen in 0 ms", "scene relax in 1800000 ms"]],
  ["cancelled", (view) => view.revertPreview(), ["scene relax", "restore kitchen"]],
])("a chosen fade counts for one preview only, when it is %s", async (_name, end, calls) => {
  const { rig, view, answerAll } = await previewing();
  expect(view.fadeMs.value).toBe(0);
  view.fadeMs.value = 1_800_000;
  void end(view);
  await answerAll();
  expect(rig.requests.map(({ call }) => call)).toEqual(calls);
  expect([view.previewed.value, view.fadeMs.value]).toEqual([null, 0]);
});

test("a chosen fade stays while another scene is tried", async () => {
  const { rig, view, answerAll } = await previewing();
  view.fadeMs.value = 5_000;
  void rig.control.previews.preview(view.room.value!, view.scenes.value[1]!);
  await answerAll();
  expect([view.previewed.value?.id, view.fadeMs.value]).toEqual(["read", 5_000]);
});
