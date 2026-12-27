import type { HouseLight } from "./api";

/** The effects that a lamp or a room offers, and which of them runs. */
export type BulbEffects = {
  effects: Array<{ name: string; active: boolean }>;
  /** No lamp runs one. */
  off: boolean;
};

/**
 * Null when there is nothing to offer. An effect counts as running when every lamp that has it runs it. Lamps that do not
 * answer are left out, or one of them would keep a chip from ever lighting up.
 */
export function roomBulbEffects(lights: readonly HouseLight[]): BulbEffects | null {
  const bulbs = lights.filter((light) => light.effects.length > 0 && light.reachable !== false);
  if (bulbs.length === 0) return null;
  return {
    effects: [...new Set(bulbs.flatMap(({ effects }) => effects))].map((name) => ({
      name,
      active: bulbs.every(({ effects, activeEffect }) => !effects.includes(name) || activeEffect === name),
    })),
    off: bulbs.every(({ activeEffect }) => activeEffect === null),
  };
}

/** One lamp's own effects. It offers them also while it does not answer, like its other controls. */
export function lampBulbEffects({ effects, activeEffect }: HouseLight): BulbEffects {
  return { effects: effects.map((name) => ({ name, active: name === activeEffect })), off: activeEffect === null };
}

export function effectLabel(name: string): string {
  const words = name.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
