import { describe, expect, test } from "bun:test";
import type { PatternRecipe } from "../src/spatial-recipes.ts";
import { createPatternList, type PatternListApi } from "../web/src/lib/pattern-list.ts";
import { EMBERS } from "./support/recipes.ts";

const TIDE: PatternRecipe = { ...EMBERS, id: "tide-1", name: "Tide" };
const dimmer: PatternRecipe = { ...EMBERS, base: { ...EMBERS.base, level: 0.02 } };

/** The page's list on a made-up server. A request waits until the test lets it through. */
function createListRig(stored: PatternRecipe[] = []) {
  let saved = stored;
  let refusal: string | null = null;
  let gate = Promise.resolve();
  const told: string[] = [];
  const answer = async (change: () => void): Promise<PatternRecipe[]> => {
    await gate;
    if (refusal !== null) throw new Error(refusal);
    change();
    return saved;
  };
  const api: PatternListApi = {
    fetchPatterns: () => answer(() => undefined),
    savePattern: (recipe) => answer(() => (saved = [...saved.filter(({ id }) => id !== recipe.id), recipe])),
    deletePattern: (id) => answer(() => (saved = saved.filter((recipe) => recipe.id !== id))),
  };
  const list = createPatternList(api, { failed: (title, cause) => void told.push(`${title}: ${cause instanceof Error ? cause.message : ""}`), warned: () => undefined });
  return {
    list,
    told,
    refuse: (message: string) => void (refusal = message),
    /** Holds requests back until the returned function is called. */
    hold(): () => void {
      const { promise, resolve } = Promise.withResolvers<void>();
      gate = promise;
      return resolve;
    },
  };
}

describe("saved patterns on the page", () => {
  test("are read, and follow what another page or an agent saves", async () => {
    const { list } = createListRig([EMBERS]);
    await list.load();
    expect(list.patterns.value).toEqual([EMBERS]);
    list.accept([EMBERS, TIDE]);
    expect(list.patterns.value).toEqual([EMBERS, TIDE]);
  });

  test("can be deleted, and stay when that fails", async () => {
    const rig = createListRig([EMBERS, TIDE]);
    await rig.list.load();
    expect(await rig.list.remove(EMBERS.id)).toBe(true);
    expect(rig.list.patterns.value).toEqual([TIDE]);
    rig.refuse("disk full");
    expect(await rig.list.remove(TIDE.id)).toBe(false);
    expect([rig.list.patterns.value, rig.told]).toEqual([[TIDE], ["Could not delete the pattern: disk full"]]);
  });
});

describe("a preview", () => {
  test("shows until it is dismissed, and a newer one takes its place", () => {
    const { list } = createListRig();
    list.show(EMBERS);
    list.show(TIDE);
    expect(list.preview.value).toEqual(TIDE);
    list.dismiss();
    expect(list.preview.value).toBeNull();
  });

  test("that is saved joins the list and is no longer a preview", async () => {
    const { list } = createListRig();
    list.show(EMBERS);
    expect(list.unsaved.value).toBe(true);
    expect(await list.savePreview()).toBe(true);
    expect([list.patterns.value, list.preview.value]).toEqual([[EMBERS], null]);
  });

  test("that cannot be saved stays, and the reason is told", async () => {
    const rig = createListRig();
    rig.list.show(EMBERS);
    rig.refuse("a pattern named Slow embers exists already");
    expect(await rig.list.savePreview()).toBe(false);
    expect([rig.list.preview.value, rig.told]).toEqual([EMBERS, ["Could not save the pattern: a pattern named Slow embers exists already"]]);
  });

  test("that arrives while another one is being saved stays on screen", async () => {
    const rig = createListRig();
    rig.list.show(EMBERS);
    const letGo = rig.hold();
    const saved = rig.list.savePreview();
    expect(rig.list.saving.value).toBe(true);
    // A second press waits for the first.
    expect(await rig.list.savePreview()).toBe(false);
    rig.list.show(TIDE);
    letGo();
    expect(await saved).toBe(true);
    expect([rig.list.preview.value, rig.list.patterns.value, rig.list.saving.value]).toEqual([TIDE, [EMBERS], false]);
  });

  test("has nothing to save once an agent has saved the same, but a new version does", () => {
    const { list } = createListRig();
    list.show(EMBERS);
    list.accept([structuredClone(EMBERS)]);
    expect(list.unsaved.value).toBe(false);
    list.show(dimmer);
    expect(list.unsaved.value).toBe(true);
    list.dismiss();
    expect(list.unsaved.value).toBe(false);
  });
});
