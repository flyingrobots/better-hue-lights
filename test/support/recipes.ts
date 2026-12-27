import { createPatternLibrary, type PatternLibrary } from "../../src/pattern-library.ts";
import type { RecipeDraft } from "../../src/recipe-schema.ts";
import type { PatternRecipe } from "../../src/spatial-recipes.ts";

/** Calm enough for the flash limit. */
export const EMBERS: PatternRecipe = {
  id: "embers-1",
  name: "Slow embers",
  detail: "Warm spots that drift toward the window.",
  base: { r: 1, g: 0.3, b: 0.05, level: 0.08 },
  layers: [{ kind: "embers", color: { r: 1, g: 0.35, b: 0.05 }, angleDeg: 270, rate: 0.4, size: 0.4, weight: 0.9 }],
};

/** Its numbers are all allowed, but at full speed it flashes six times a second. */
export const STROBE: PatternRecipe = {
  id: "strobe-1",
  name: "Strobe",
  base: { r: 0, g: 0, b: 0, level: 0 },
  layers: [{ kind: "drift", colors: [{ r: 0, g: 0, b: 0 }, { r: 1, g: 1, b: 1 }], angleDeg: 0, wavelength: 0.5, speed: 1.5, weight: 1 }],
};

export function draftOf({ id: _id, ...draft }: PatternRecipe): RecipeDraft {
  return draft;
}

/** The real library on a store in memory. */
export function memoryPatterns(stored: PatternRecipe[] | null = null): PatternLibrary {
  let saved = stored;
  return createPatternLibrary({
    read: async () => saved,
    write: async (next) => {
      saved = next;
    },
  });
}
