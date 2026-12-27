import { actionFor } from "../../../src/space-match";
import type { HouseRoom, SpaceAction } from "./api";

/** Presets that stay as they are. Sleep is a preset too, but its room and brightness are a matter of taste. */
export const FIXED_SPACES: readonly string[] = ["awake", "off"];
/** Spaces that cannot be deleted. */
export const PRESET_SPACES: readonly string[] = [...FIXED_SPACES, "sleep"];

export type SpaceRow = {
  roomId: string;
  name: string;
  power: "leave" | "off" | "on";
  brightness: number;
  /** Kept as saved. The editor changes only power and brightness. */
  color: Pick<SpaceAction, "mirek" | "xy">;
};

export function spaceRows(actions: readonly SpaceAction[], rooms: readonly HouseRoom[]): SpaceRow[] {
  return rooms.filter((room) => room.kind === "room").map((room) => {
    const action = actionFor(actions, room.id);
    const color: SpaceRow["color"] = {};
    if (action?.mirek !== undefined) color.mirek = action.mirek;
    if (action?.xy !== undefined) color.xy = action.xy;
    return {
      roomId: room.id,
      name: room.name,
      power: action === undefined ? "leave" : action.on ? "on" : "off",
      brightness: Math.round(action?.brightness ?? (action?.on === true ? 100 : 50)),
      color,
    };
  });
}

/** Keeps the space's home action while it still sets every room, so a room added later is covered too. */
export function spaceActions(rows: readonly SpaceRow[], before: readonly SpaceAction[]): SpaceAction[] {
  const named = rows.flatMap((row): SpaceAction[] => {
    if (row.power === "leave") return [];
    return [row.power === "off" ? { roomId: row.roomId, on: false } : { roomId: row.roomId, on: true, brightness: row.brightness, ...row.color }];
  });
  const home = before.filter((action) => action.home === true).at(-1);
  if (home === undefined || named.length < rows.length) return named;
  return [home, ...named.filter((action) => !sameState(action, home))];
}

function sameState(a: SpaceAction, b: SpaceAction): boolean {
  if (!a.on || !b.on) return a.on === b.on;
  return a.brightness === b.brightness && a.mirek === b.mirek && a.xy?.x === b.xy?.x && a.xy?.y === b.xy?.y;
}
