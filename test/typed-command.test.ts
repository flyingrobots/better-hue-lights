import { expect, test } from "bun:test";
import { createPageRig } from "./support/page-server.ts";

test("a typed command shows what the bridge warned about", async () => {
  const rig = createPageRig();
  const done = rig.control.runCommand("turn the kitchen off");
  rig.requests[0]?.answer(["sink may not have followed"]);
  expect(await done).toBe(true);
  expect(rig.told).toEqual(["sink may not have followed"]);
});

test("one that goes well says nothing", async () => {
  const rig = createPageRig();
  const done = rig.control.runCommand("turn the kitchen off");
  rig.requests[0]?.answer();
  expect(await done).toBe(true);
  expect(rig.told).toEqual([]);
});
