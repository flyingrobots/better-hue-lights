/*
 * What a space does to each light, and whether the house already is that way. The server and the page ask the same
 * question, so they share the answer. This file imports nothing, because the page bundles it too.
 */

type RoomAction = {
  roomId?: string | undefined;
  home?: boolean | undefined;
  on: boolean;
  brightness?: number | undefined;
  mirek?: number | undefined;
  xy?: { x: number; y: number } | undefined;
};

type MatchedLight = {
  id: string;
  on: boolean;
  brightness: number | null;
  color: boolean;
  xy: { x: number; y: number } | null;
  mirek: number | null;
  mirekMin: number | null;
  mirekMax: number | null;
};

type MatchedRooms = { rooms: readonly { id: string; kind: "room" | "zone"; lightIds: readonly string[] }[] };

/** The bridge rounds what it is given, and a lamp reports the nearest value it can reach. */
const LEVEL_SLACK = 1;
const MIREK_SLACK = 8;
const XY_SLACK = 0.02;

/** What a space does to a room, or to a light in no room: the room's own action, else the home action. */
export function actionFor<Action extends RoomAction>(actions: readonly Action[], roomId: string | undefined): Action | undefined {
  const own = actions.filter((action) => action.roomId !== undefined && action.roomId === roomId).at(-1);
  return own ?? actions.filter((action) => action.home === true).at(-1);
}

/** A light's zones play no part, because a space names only rooms. */
export function actionForLight<Action extends RoomAction>(actions: readonly Action[], house: MatchedRooms, lightId: string): Action | undefined {
  return actionFor(actions, house.rooms.find((room) => room.kind === "room" && room.lightIds.includes(lightId))?.id);
}

/** True when every light the space reaches is as the space would leave it. */
export function matchesHouse(actions: readonly RoomAction[], house: MatchedRooms & { lights: readonly MatchedLight[] }): boolean {
  let reached = 0;
  for (const light of house.lights) {
    const action = actionForLight(actions, house, light.id);
    if (action === undefined) continue;
    if (!agrees(light, action)) return false;
    reached += 1;
  }
  return reached > 0;
}

function agrees(light: MatchedLight, action: RoomAction): boolean {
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
