import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patternsPath } from "../src/config-dir.ts";
import { createPatternLibrary, filePatternStore, resolveRecipe, withId } from "../src/pattern-library.ts";
import { recipeDraftSchema, recipeSchema } from "../src/recipe-schema.ts";
import type { PatternRecipe } from "../src/spatial-recipes.ts";
import { draftOf, EMBERS, memoryPatterns, STROBE } from "./support/recipes.ts";

const tide: PatternRecipe = { id: "tide-1", name: "Tide", base: { r: 0, g: 0.1, b: 0.3, level: 0.5 }, layers: [{ kind: "breathe", color: { r: 0, g: 0.4, b: 1 }, periodSec: 8, weight: 0.5 }] };

describe("saved recipes", () => {
  test("a new one gets an id, and goes to the end of the list", async () => {
    const library = memoryPatterns([EMBERS]);
    const saved = await library.save(draftOf(tide));
    expect(saved).toEqual({ ...tide, id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(await library.list()).toEqual([EMBERS, saved]);
  });

  test("one with the id of a saved recipe replaces it where it is", async () => {
    const library = memoryPatterns([EMBERS, tide]);
    const dimmer = { ...EMBERS, name: "Dim embers" };
    expect(await library.save(dimmer)).toEqual(dimmer);
    expect(await library.list()).toEqual([dimmer, tide]);
  });

  // A preview has an id before it is saved.
  test("one with an id of its own keeps it", async () => {
    const library = memoryPatterns();
    await library.save(EMBERS);
    expect(await library.list()).toEqual([EMBERS]);
  });

  test("one that would flash, one whose name is taken, and one too many are refused", async () => {
    const library = memoryPatterns([EMBERS]);
    await expect(library.save(STROBE)).rejects.toThrow("the limit is 3 (WCAG 2.3.1)");
    await expect(library.save({ ...draftOf(tide), name: "slow EMBERS" })).rejects.toThrow("a pattern named Slow embers exists already; use another name, or its id embers-1 to replace it");
    expect(await library.list()).toEqual([EMBERS]);
    const full = memoryPatterns(Array.from({ length: 100 }, (_, index) => ({ ...tide, id: `tide-${index}`, name: `Tide ${index}` })));
    await expect(full.save(EMBERS)).rejects.toThrow("100 patterns are saved");
    expect(await full.save({ ...tide, id: "tide-7", name: "Tide 7" })).toMatchObject({ id: "tide-7" });
  });

  test("a removal says what is gone, and an unknown id removes nothing", async () => {
    const library = memoryPatterns([EMBERS, tide]);
    expect(await library.remove("embers-1")).toEqual(EMBERS);
    await expect(library.remove("Tide")).rejects.toThrow("no saved pattern has that id");
    expect(await library.list()).toEqual([tide]);
  });

  test("two saves at once are both kept, and each tells who listens", async () => {
    const library = memoryPatterns();
    const heard: string[][] = [];
    const forget = library.onChange((recipes) => heard.push(recipes.map(({ name }) => name)));
    await Promise.all([library.save(EMBERS), library.save(tide)]);
    forget();
    await library.remove(tide.id);
    expect(heard).toEqual([["Slow embers"], ["Slow embers", "Tide"]]);
  });

  test("a save that fails holds up nothing, and tells nobody", async () => {
    const heard: unknown[] = [];
    let full = true;
    const library = createPatternLibrary({ read: async () => null, write: async () => (full ? Promise.reject(new Error("disk full")) : undefined) });
    library.onChange((recipes) => heard.push(recipes));
    await expect(library.save(EMBERS)).rejects.toThrow("disk full");
    expect(heard).toEqual([]);
    full = false;
    expect(await library.save(EMBERS)).toEqual(EMBERS);
  });

  test("live in patterns.json, which only this user can read", async () => {
    const path = patternsPath(join(mkdtempSync(join(tmpdir(), "better-hue-lights-patterns-")), "app"));
    expect(path).toEndWith("/app/patterns.json");
    await createPatternLibrary(filePatternStore(path)).save(EMBERS);
    expect(await createPatternLibrary(filePatternStore(path)).list()).toEqual([EMBERS]);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual([EMBERS]);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    writeFileSync(path, JSON.stringify([{ ...EMBERS, layers: [] }]));
    await expect(createPatternLibrary(filePatternStore(path)).list()).rejects.toThrow("patterns.json is damaged");
  });
});

test("a recipe is found by its id, its name, or a part of its name", () => {
  expect(["tide-1", "TIDE", "embers"].map((query) => resolveRecipe(query, [EMBERS, tide]).id)).toEqual(["tide-1", "tide-1", "embers-1"]);
  expect(() => resolveRecipe("sunset", [EMBERS, tide])).toThrow("no pattern matches sunset");
  expect(() => resolveRecipe("e", [EMBERS, tide])).toThrow("e matches");
});

describe("a recipe from outside", () => {
  const drift = { kind: "drift", colors: [{ r: 1, g: 0, b: 0 }, { r: 0, g: 0, b: 1 }], angleDeg: 0, wavelength: 2, speed: 0.2, weight: 1 };
  const radial = { kind: "radial", colors: drift.colors, center: { x: 0, y: 0 }, speed: 0.2, weight: 1 };
  const embers = { kind: "embers", color: { r: 1, g: 0.3, b: 0 }, angleDeg: 0, rate: 0.5, size: 0.4, weight: 1 };
  const breathe = { kind: "breathe", color: { r: 1, g: 0.3, b: 0 }, periodSec: 6, weight: 1 };
  const draft = (more: object = {}) => ({ name: "Test", base: { r: 0, g: 0, b: 0, level: 0 }, layers: [drift], ...more });
  const layer = (base: object, more: object) => draft({ layers: [{ ...base, ...more }] });
  const four = Array.from({ length: 5 }, () => ({ r: 1, g: 1, b: 1 }));

  test.each<[string, object]>([
    ["a name of 40 letters", draft({ name: "n".repeat(40) })],
    ["a detail of 120 letters", draft({ detail: "d".repeat(120) })],
    ["three layers", draft({ layers: [radial, embers, breathe] })],
    ["the least of everything", draft({ layers: [{ ...drift, wavelength: 0.5, speed: 0.05, weight: 0 }, { ...embers, rate: 0.1, size: 0.15 }, { ...breathe, periodSec: 2 }] })],
    ["the most of everything", draft({ layers: [{ ...drift, colors: four.slice(1), wavelength: 6, speed: 1.5, weight: 1 }, { ...embers, rate: 1.5, size: 1 }, { ...breathe, periodSec: 20 }] })],
  ])("can have %s", (_name, value) => {
    expect(recipeDraftSchema.safeParse(value).success).toBe(true);
  });

  test.each<[string, object]>([
    ["no name", draft({ name: "  " })],
    ["a name of 41 letters", draft({ name: "n".repeat(41) })],
    ["a detail of 121 letters", draft({ detail: "d".repeat(121) })],
    ["the name of a built-in pattern", draft({ name: "Wave" })],
    ["the id of a built-in pattern", draft({ id: "wave" })],
    ["an id that is no address", draft({ id: "../spaces" })],
    ["no layer", draft({ layers: [] })],
    ["four layers", draft({ layers: [drift, radial, embers, breathe] })],
    ["a kind nobody knows", layer(drift, { kind: "strobe" })],
    ["a setting nobody knows", layer(drift, { blink: true })],
    ["a base brighter than full", draft({ base: { r: 1, g: 1, b: 1, level: 1.1 } })],
    ["a color below black", layer(breathe, { color: { r: -0.1, g: 0, b: 0 } })],
    ["one color", layer(drift, { colors: drift.colors.slice(1) })],
    ["five colors", layer(radial, { colors: four })],
    ["a short wave", layer(drift, { wavelength: 0.4 })],
    ["a long wave", layer(drift, { wavelength: 6.1 })],
    ["a drift that stands still", layer(drift, { speed: 0 })],
    ["a fast ring", layer(radial, { speed: 1.6 })],
    ["a center outside the room", layer(radial, { center: { x: 1.1, y: 0 } })],
    ["too many embers", layer(embers, { rate: 1.6 })],
    ["tiny embers", layer(embers, { size: 0.1 })],
    ["a quick breath", layer(breathe, { periodSec: 1.9 })],
    ["a weight above 1", layer(breathe, { weight: 1.1 })],
  ])("cannot have %s", (_name, value) => {
    expect(recipeDraftSchema.safeParse(value).success).toBe(false);
  });

  // Oracle: whoever sent it, often an agent, can repair it from this alone.
  test.each<[string, object, (string | number)[], string]>([
    ["a number", layer(embers, { rate: 9 }), ["layers", 0, "rate"], "<=1.5"],
    ["a number in a color", draft({ layers: [breathe, { ...drift, colors: [drift.colors[0], { r: 2, g: 0, b: 0 }] }] }), ["layers", 1, "colors", 1, "r"], "<=1"],
    ["a layer", layer(drift, { kind: "strobe" }), ["layers", 0, "kind"], "'drift' | 'radial' | 'embers' | 'breathe'"],
    ["a name", draft({ name: "Storm " }), ["name"], "a built-in pattern has that name"],
  ])("is refused with the place and the limit of %s", (_name, value, path, message) => {
    expect(recipeDraftSchema.safeParse(value).error?.issues).toEqual([expect.objectContaining({ path, message: expect.stringContaining(message) })]);
  });

  // Oracle: the page compares two recipes as text, to see whether a preview is saved or running already.
  test("has its parts in the same order when it comes back", () => {
    const { id, name, detail, base, layers } = EMBERS;
    const sent = withId(recipeDraftSchema.parse({ layers: layers.map((layer) => Object.fromEntries(Object.entries(layer).reverse())), detail, base: { level: base.level, b: base.b, g: base.g, r: base.r }, name, id }));
    expect(sent).toEqual(EMBERS);
    expect(JSON.stringify(sent)).toBe(JSON.stringify(recipeSchema.parse(EMBERS)));
    expect(JSON.stringify(recipeSchema.parse(sent))).toBe(JSON.stringify(sent));
  });

  test("loses the spaces around its texts, and what is undefined", () => {
    expect<unknown>(recipeDraftSchema.parse(draft({ name: "  Slow tide ", detail: " Blue. " }))).toStrictEqual({ ...draft(), name: "Slow tide", detail: "Blue." });
    expect<unknown>(recipeDraftSchema.parse(draft({ id: undefined, detail: undefined }))).toStrictEqual(draft());
  });
});
