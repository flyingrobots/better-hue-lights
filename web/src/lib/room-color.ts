import type { Gamut, HouseLight } from "./api";
import { sameGamut } from "./color-picker";

export type RoomColor = {
  color: boolean;
  xy: { x: number; y: number } | null;
  /** Null when the room shows a color. */
  mirek: number | null;
  mirekMin: number | null;
  mirekMax: number | null;
  /** The one its color lamps share. Null when they differ, and then each lamp comes as close as it can by itself. */
  gamut: Gamut | null;
};

/** One color state for a whole room, or null when no lamp in it can change color or warmth. */
export function roomColor(lights: readonly HouseLight[]): RoomColor | null {
  const able = lights.filter((light) => light.color || hasWarmth(light));
  if (able.length === 0) return null;
  const warm = able.filter(hasWarmth);
  const range =
    warm.length === 0
      ? { mirekMin: null, mirekMax: null }
      : {
          mirekMin: Math.max(...warm.map((light) => light.mirekMin ?? 0)),
          mirekMax: Math.min(...warm.map((light) => light.mirekMax ?? 0)),
        };
  const shown = shownLights(able);
  const whites = shown.flatMap((light) => (light.mirek === null ? [] : [light.mirek]));
  const colors = shown.flatMap((light) => (light.mirek === null && light.xy !== null ? [light.xy] : []));
  const gamuts = able.filter((light) => light.color).map((light) => light.gamut);
  const first = gamuts[0] ?? null;
  const white = whites.length > 0 && whites.length >= colors.length;
  return {
    color: able.some((light) => light.color),
    xy: (white ? shown.find((light) => light.xy !== null)?.xy : colors[0]) ?? null,
    mirek: white ? Math.round(whites.reduce((sum, mirek) => sum + mirek, 0) / whites.length) : null,
    ...range,
    gamut: gamuts.every((gamut) => sameGamut(gamut, first)) ? first : null,
  };
}

/** The lamps you can see: lit and answering, falling back when there are none. */
export function shownLights(lights: readonly HouseLight[]): HouseLight[] {
  const answering = lights.filter((light) => light.reachable !== false);
  const pool = answering.length > 0 ? answering : [...lights];
  const lit = pool.filter((light) => light.on);
  return lit.length > 0 ? lit : pool;
}

function hasWarmth(light: HouseLight): boolean {
  return light.mirekMin !== null && light.mirekMax !== null;
}
