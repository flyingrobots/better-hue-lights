import type { House, HouseLight, HouseRoom, SpaceAction } from "./api";

/** Presets that stay as they are. Sleep is a preset too, but its room and brightness are a matter of taste. */
export const FIXED_SPACES: readonly string[] = ["awake", "off"];
/** Spaces that cannot be deleted. */
export const PRESET_SPACES: readonly string[] = [...FIXED_SPACES, "sleep"];

/** The bridge rounds what it is given, and a lamp reports the nearest value it can reach. */
const LEVEL_SLACK = 1;
const MIREK_SLACK = 8;
const XY_SLACK = 0.02;

/** What a space does to a room, or to a light in no room: the room's own action, else the home action. */
export function actionFor(actions: readonly SpaceAction[], roomId: string | undefined): SpaceAction | undefined {
  const own = actions.filter((action) => action.roomId !== undefined && action.roomId === roomId).at(-1);
  return own ?? actions.filter((action) => action.home === true).at(-1);
}

/** A light's zones play no part, because a space names only rooms. */
export function actionForLight(actions: readonly SpaceAction[], house: House, lightId: string): SpaceAction | undefined {
  return actionFor(actions, house.rooms.find((room) => room.kind === "room" && room.lightIds.includes(lightId))?.id);
}

/** True when every light the space reaches is as the space would leave it. */
export function matchesHouse(actions: readonly SpaceAction[], house: House): boolean {
  let reached = 0;
  for (const light of house.lights) {
    const action = actionForLight(actions, house, light.id);
    if (action === undefined) continue;
    if (!agrees(light, action)) return false;
    reached += 1;
  }
  return reached > 0;
}

function agrees(light: HouseLight, action: SpaceAction): boolean {
  if (light.on !== action.on) return false;
  if (!action.on) return true;
  if (action.brightness !== undefined && light.brightness !== null && Math.abs(light.brightness - action.brightness) > LEVEL_SLACK) return false;
  if (action.mirek !== undefined && light.mirekMin !== null && light.mirekMax !== null) {
    const wanted = Math.min(light.mirekMax, Math.max(light.mirekMin, action.mirek));
    return light.mirek !== null && Math.abs(light.mirek - wanted) <= MIREK_SLACK;
  }
  if (action.xy !== undefined && light.color) {
    return light.mirek === null && light.xy !== null && Math.hypot(light.xy.x - action.xy.x, light.xy.y - action.xy.y) <= XY_SLACK;
  }
  return true;
}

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
