import type { HouseRoom } from "./api";

/**
 * True when a write under this key (`light:<id>` or `room:<id>`) reaches any of these lamps. A zone shares lamps with
 * rooms, so a write to one keeps the other busy.
 */
export function writeReaches(key: string, lightIds: readonly string[], rooms: readonly HouseRoom[]): boolean {
  if (key.startsWith("light:")) return lightIds.includes(key.slice(6));
  if (!key.startsWith("room:")) return false;
  const room = rooms.find((candidate) => candidate.id === key.slice(5));
  return room !== undefined && room.lightIds.some((id) => lightIds.includes(id));
}
