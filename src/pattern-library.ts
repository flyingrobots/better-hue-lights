import { randomUUID } from "node:crypto";
import { z } from "zod";
import { patternsPath } from "./config-dir.ts";
import { resolvePlace } from "./house.ts";
import { jsonFile, type JsonFile } from "./json-file.ts";
import { recipeSchema, type RecipeDraft } from "./recipe-schema.ts";
import { checkRecipeSafety, type PatternRecipe } from "./spatial-recipes.ts";

const MOST_SAVED = 100;

export type PatternStore = JsonFile<PatternRecipe[]>;

/** The recipes somebody saved. The built-in patterns are not among them. */
export type PatternLibrary = {
  list: () => Promise<PatternRecipe[]>;
  /** Replaces the recipe with this id, or adds a new one. */
  save: (draft: RecipeDraft) => Promise<PatternRecipe>;
  remove: (id: string) => Promise<PatternRecipe>;
  /** Calls back with the whole list after a save or a removal. */
  onChange: (listener: (recipes: PatternRecipe[]) => void) => () => void;
};

export function createPatternLibrary(store: PatternStore): PatternLibrary {
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<(recipes: PatternRecipe[]) => void>();
  const list = async (): Promise<PatternRecipe[]> => (await store.read()) ?? [];

  /** Runs changes one after another, so two saves at once cannot drop each other's recipe. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = last.then(work);
    last = run.catch(() => undefined);
    return run;
  }

  async function write(recipes: PatternRecipe[]): Promise<void> {
    await store.write(recipes);
    for (const listener of listeners) listener(recipes);
  }

  return {
    list,
    save: (draft) => inTurn(async () => {
      const recipe = requireSafe(withId(draft));
      const recipes = await list();
      const known = recipes.some(({ id }) => id === recipe.id);
      // Two of the same name could not be told apart by whoever asks for one by its name.
      const twin = recipes.find(({ id, name }) => id !== recipe.id && name.toLowerCase() === recipe.name.toLowerCase());
      if (twin !== undefined) throw new Error(`a pattern named ${twin.name} exists already; use another name, or its id ${twin.id} to replace it`);
      if (!known && recipes.length >= MOST_SAVED) throw new Error(`${MOST_SAVED} patterns are saved, which is the most; delete one first`);
      await write(known ? recipes.map((saved) => (saved.id === recipe.id ? recipe : saved)) : [...recipes, recipe]);
      return recipe;
    }),
    remove: (id) => inTurn(async () => {
      const recipes = await list();
      const gone = recipes.find((recipe) => recipe.id === id);
      if (gone === undefined) throw new Error("no saved pattern has that id");
      await write(recipes.filter((recipe) => recipe !== gone));
      return gone;
    }),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function filePatternStore(path = patternsPath()): PatternStore {
  return jsonFile(path, z.array(recipeSchema));
}

/** The recipe to show or to save: a new one gets an id. */
export function withId(draft: RecipeDraft): PatternRecipe {
  return { id: randomUUID(), ...draft };
}

/** The same recipe, or an error that says why nobody should see it. */
export function requireSafe(recipe: PatternRecipe): PatternRecipe {
  const checked = checkRecipeSafety(recipe);
  if (!checked.ok) throw new Error(checked.reason);
  return recipe;
}

/** Finds a saved recipe by its id or its name. */
export function resolveRecipe(query: string, recipes: readonly PatternRecipe[]): PatternRecipe {
  return resolvePlace(query, recipes.map((recipe) => ({ id: recipe.id, name: recipe.name, kind: "recipe" as const, recipe })), ["recipe"], "pattern").recipe;
}
