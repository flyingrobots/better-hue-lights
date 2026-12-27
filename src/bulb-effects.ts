/**
 * The effects a bulb runs by itself, such as candle. The page and the server share these rules, which were seen on a real
 * bridge: a color or a white ends an effect, power and brightness do not, and an effect that comes with a color wins.
 */

/** Ends an effect. The lamp keeps the color the effect left. */
export const NO_EFFECT = "no_effect";

type Bulb = { effects: readonly string[]; brightness: number | null };

export type EffectPatch = { effect: string; on?: boolean; brightness?: number };

/** Null when the bridge names no effect, or says that none runs. */
export function readActiveEffect(status: string | undefined): string | null {
  return status === undefined || status === NO_EFFECT ? null : status;
}

/** True for a lamp that has the effect. Ending one is for every lamp that has any. */
export function takesEffect(light: Pick<Bulb, "effects">, effect: string): boolean {
  return effect === NO_EFFECT ? light.effects.length > 0 : light.effects.includes(effect);
}

/** Starts an effect at the lamp's own level. Without one, the bridge moves the lamp to the effect's level, which can be full. */
export function effectPatch({ brightness }: Pick<Bulb, "brightness">, effect: string): EffectPatch {
  if (effect === NO_EFFECT) return { effect };
  return { effect, on: true, ...(brightness !== null && brightness > 0 ? { brightness } : {}) };
}

/**
 * The effect to send with a write that puts a lamp back, if any. A color in that write ends whatever runs by itself, so only
 * a write without one has to say that there was no effect.
 */
export function effectToRestore(was: { activeEffect: string | null }, light: Pick<Bulb, "effects">, hasColor: boolean): string | undefined {
  if (was.activeEffect !== null) return was.activeEffect;
  return light.effects.length > 0 && !hasColor ? NO_EFFECT : undefined;
}
