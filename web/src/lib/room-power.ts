import type { LightSnapshot } from "./scene-audition";

export type RoomRestoreMap = Record<string, LightSnapshot[]>;

export function rememberRoomOff(map: RoomRestoreMap, roomId: string, lights: readonly LightSnapshot[]): RoomRestoreMap {
  return {
    ...map,
    [roomId]: lights.map((light) => ({
      id: light.id,
      on: light.on,
      brightness: light.brightness,
      xy: light.xy === null ? null : { x: light.xy.x, y: light.xy.y },
      mirek: light.mirek,
      color: light.color,
    })),
  };
}

/** The server refuses a restore that does not name exactly the room's lamps, and a zone's lamps can be edited in the Hue app. */
export function fitsRoom(lights: readonly LightSnapshot[], lightIds: readonly string[]): boolean {
  return lights.length === lightIds.length && lights.every((light) => lightIds.includes(light.id));
}

export function takeRoomOn(map: RoomRestoreMap, roomId: string): { lights: LightSnapshot[] | null; next: RoomRestoreMap } {
  const lights = map[roomId];
  if (lights === undefined) return { lights: null, next: map };
  const next = { ...map };
  delete next[roomId];
  return { lights, next };
}

export function parseRoomRestoreMap(raw: string | null): RoomRestoreMap {
  if (raw === null || raw.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const next: RoomRestoreMap = {};
    for (const [roomId, lights] of Object.entries(parsed)) {
      if (!Array.isArray(lights) || !lights.every(isLightSnapshot)) return {};
      next[roomId] = lights;
    }
    return next;
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLightSnapshot(value: unknown): value is LightSnapshot {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || typeof value.on !== "boolean" || typeof value.color !== "boolean") return false;
  if (!(value.brightness === null || typeof value.brightness === "number")) return false;
  if (!(value.mirek === null || typeof value.mirek === "number")) return false;
  if (value.xy === null) return true;
  return isRecord(value.xy) && typeof value.xy.x === "number" && typeof value.xy.y === "number";
}
