import type { LampHealth, LampHealthTag } from "../../../src/lamp-health";

/** A lamp in the list has had a drop, so one without a pattern is not called healthy. */
export const TAG_LABELS: Record<LampHealthTag, string> = { flaky: "Flaky signal", wall_switch: "Wall switch", healthy: "No pattern yet" };

const ORDER: Record<LampHealthTag, number> = { flaky: 0, wall_switch: 1, healthy: 2 };

/** The lamps that were away in the last seven days, the ones to look at first. */
export function lampsWithDrops(lights: readonly LampHealth[]): LampHealth[] {
  return lights.filter((light) => light.drops7d > 0 || light.totalOfflineMs7d > 0).sort((a, b) => ORDER[a.tag] - ORDER[b.tag] || b.drops7d - a.drops7d);
}

export function offlineText(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  const hours = Math.floor(minutes / 60);
  if (hours < 1) return `${minutes} min`;
  const days = Math.floor(hours / 24);
  if (days < 1) return withRest(`${hours} h`, minutes % 60, "min");
  return withRest(`${days} d`, hours % 24, "h");
}

function withRest(text: string, rest: number, unit: string): string {
  return rest === 0 ? text : `${text} ${rest} ${unit}`;
}
