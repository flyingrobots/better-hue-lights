import type { z } from "zod";
import { RecipeDraft as generatedDraft } from "./generated/recipe-draft.zod.ts";
import type { PatternRecipe, RecipeDraft } from "./generated/recipe.types.ts";
import { PatternRecipe as generatedRecipe } from "./generated/recipe.zod.ts";
import { isShader } from "./spatial-shaders.ts";

/*
 * What a recipe from outside must be. Its shape and its limits come from spec/recipe.graphql. Only the rule that needs
 * the list of built-in patterns is written here.
 */

export type { RecipeDraft };

export const recipeSchema = ownIdentity(generatedRecipe.transform(tidy)) satisfies z.ZodType<PatternRecipe>;

/** A recipe that may not have been saved yet. */
export const recipeDraftSchema = ownIdentity(
  generatedDraft.transform(({ id, ...draft }) => ({ ...(id !== undefined && { id }), ...tidy(draft) })),
) satisfies z.ZodType<RecipeDraft>;

type Texts = { name: string; detail?: string | undefined };

/** Without spaces around its texts, and without a detail that is there but undefined. */
function tidy<Recipe extends Texts>({ name, detail, ...rest }: Recipe) {
  return { ...rest, name: name.trim(), ...(detail !== undefined && { detail: detail.trim() }) };
}

/** A name or an id must not lead to a built-in pattern. */
function ownIdentity<Recipe extends RecipeDraft>(schema: z.ZodType<Recipe>): z.ZodType<Recipe> {
  return schema
    .refine(({ id }) => id === undefined || !isShader(id), { path: ["id"], message: "a built-in pattern has that id" })
    .refine(({ name }) => !isShader(name.toLowerCase()), { path: ["name"], message: "a built-in pattern has that name" });
}
