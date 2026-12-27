import { computed, ref, type ComputedRef, type Ref } from "vue";
import type { PatternRecipe } from "../../../src/spatial-recipes";
import type { Notices } from "./house-store";

export type PatternListApi = {
  fetchPatterns: () => Promise<PatternRecipe[]>;
  savePattern: (recipe: PatternRecipe) => Promise<PatternRecipe[]>;
  deletePattern: (id: string) => Promise<PatternRecipe[]>;
};

export type PatternList = {
  /** The saved recipes. */
  patterns: Readonly<Ref<PatternRecipe[]>>;
  /** A recipe an agent wants to show. */
  preview: Readonly<Ref<PatternRecipe | null>>;
  /** The preview is not saved in this form. */
  unsaved: ComputedRef<boolean>;
  /** A change is being saved, and another one has to wait. */
  saving: Readonly<Ref<boolean>>;
  load: () => Promise<void>;
  /** What the live stream says is saved. */
  accept: (recipes: PatternRecipe[]) => void;
  show: (recipe: PatternRecipe) => void;
  dismiss: () => void;
  /** True once the server has it. It is a saved recipe then, and no longer a preview. */
  savePreview: () => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
};

/** The saved recipes, and the one an agent is showing. Starting one is a write to the lamps, which the house store does. */
export function createPatternList(api: PatternListApi, notices: Notices): PatternList {
  const patterns = ref<PatternRecipe[]>([]);
  const preview = ref<PatternRecipe | null>(null);
  const saving = ref(false);

  async function change(failure: string, work: () => Promise<PatternRecipe[]>): Promise<boolean> {
    if (saving.value) return false;
    saving.value = true;
    try {
      patterns.value = await work();
      return true;
    } catch (cause) {
      notices.failed(failure, cause);
      return false;
    } finally {
      saving.value = false;
    }
  }

  return {
    patterns,
    preview,
    unsaved: computed(() => preview.value !== null && !patterns.value.some((saved) => sameRecipe(saved, preview.value))),
    saving,
    async load() {
      try {
        patterns.value = await api.fetchPatterns();
      } catch (cause) {
        notices.failed("Could not read the saved patterns", cause);
      }
    },
    accept: (recipes) => void (patterns.value = recipes),
    show: (recipe) => void (preview.value = recipe),
    dismiss: () => void (preview.value = null),
    async savePreview() {
      const recipe = preview.value;
      if (recipe === null) return false;
      const saved = await change("Could not save the pattern", () => api.savePattern(recipe));
      // Another preview may have come in while this one was being saved.
      if (saved && preview.value === recipe) preview.value = null;
      return saved;
    },
    remove: (id) => change("Could not delete the pattern", () => api.deletePattern(id)),
  };
}

/** All recipes come from the server, which writes their parts in one order. */
export function sameRecipe(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
