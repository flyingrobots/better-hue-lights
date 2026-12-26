import type { House, HouseLight, HouseRoom, HouseScene } from "./api";
import { lampSwatch } from "./lamp-color";
import { shownLights } from "./room-color";

export function lightsIn(house: House | null, room: HouseRoom): HouseLight[] {
  return (house?.lights ?? []).filter((light) => room.lightIds.includes(light.id));
}

export function scenesIn(house: House | null, room: HouseRoom): HouseScene[] {
  return (house?.scenes ?? []).filter((scene) => scene.roomId === room.id);
}

export function anyOn(lights: readonly HouseLight[]): boolean {
  return lights.some((light) => light.on);
}

/** False for a room of plugs, which has no brightness to show or set. */
export function canDim(lights: readonly HouseLight[]): boolean {
  return lights.some((light) => light.dimmable);
}

/** The average of the lit lamps, or 0 when the room is off. */
export function averageBrightness(lights: readonly HouseLight[]): number {
  const levels = lights.flatMap((light) => (light.on && light.brightness !== null ? [light.brightness] : []));
  if (levels.length === 0) return 0;
  return Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length);
}

/** The room's lit colors side by side, or grey when it is off. */
export function roomSwatch(lights: readonly HouseLight[]): string {
  const colors = [...new Set(shownLights(lights).map(lampSwatch))];
  return colors.length > 1 ? `conic-gradient(${colors.join(", ")})` : (colors[0] ?? "var(--muted)");
}
