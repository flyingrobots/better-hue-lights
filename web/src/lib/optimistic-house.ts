import type { House, HouseLight, SpaceAction } from "./api";
import type { LightSnapshot } from "./scene-audition";
import { actionForLight } from "../../../src/space-match";

export type LightPatch = {
  on?: boolean;
  brightness?: number;
  mirek?: number;
  xy?: { x: number; y: number };
};

export function patchLight(house: House, lightId: string, patch: LightPatch): House {
  return {
    ...house,
    lights: house.lights.map((light) => (light.id === lightId ? applyLightPatch(light, patch) : light)),
  };
}

export function patchRoomPower(house: House, roomId: string, on: boolean): House {
  const ids = roomLightIds(house, roomId);
  return {
    ...house,
    lights: house.lights.map((light) => (ids.has(light.id) ? { ...light, on } : light)),
  };
}

export function patchRoomBrightness(house: House, roomId: string, brightness: number): House {
  const ids = roomLightIds(house, roomId);
  return {
    ...house,
    lights: house.lights.map((light) =>
      ids.has(light.id) ? applyLightPatch(light, { on: true, brightness }) : light,
    ),
  };
}

/** Reaches only the lamps that can show the choice, the way the bridge applies a group write. */
export function patchRoomColor(house: House, roomId: string, patch: LightPatch): House {
  const ids = roomLightIds(house, roomId);
  return {
    ...house,
    lights: house.lights.map((light) => {
      if (!ids.has(light.id)) return light;
      return applyLightPatch(light, withinReach(light, patch));
    }),
  };
}

export function patchRoomRestore(house: House, lights: readonly LightSnapshot[]): House {
  const saved = new Map(lights.map((light) => [light.id, light]));
  return {
    ...house,
    lights: house.lights.map((light) => {
      const snapshot = saved.get(light.id);
      if (snapshot === undefined) return light;
      return {
        ...light,
        on: snapshot.on,
        brightness: snapshot.brightness,
        mirek: snapshot.mirek,
        xy: snapshot.xy === null ? null : { x: snapshot.xy.x, y: snapshot.xy.y },
      };
    }),
  };
}

export function patchSpace(house: House, actions: readonly SpaceAction[]): House {
  return {
    ...house,
    lights: house.lights.map((light) => {
      const action = actionForLight(actions, house, light.id);
      if (action === undefined) return light;
      return action.on ? applyLightPatch(light, withinReach(light, action)) : { ...light, on: false };
    }),
  };
}

function withinReach(light: HouseLight, patch: LightPatch): LightPatch {
  const next: LightPatch = {};
  if (patch.on !== undefined) next.on = patch.on;
  if (patch.brightness !== undefined) next.brightness = patch.brightness;
  if (patch.xy !== undefined && light.color) next.xy = patch.xy;
  if (patch.mirek !== undefined && light.mirekMin !== null && light.mirekMax !== null) {
    next.mirek = Math.min(light.mirekMax, Math.max(light.mirekMin, patch.mirek));
  }
  return next;
}

function applyLightPatch(light: HouseLight, patch: LightPatch): HouseLight {
  const next: HouseLight = { ...light };
  if (patch.on !== undefined) next.on = patch.on;
  if (patch.brightness !== undefined) {
    next.brightness = patch.brightness;
    if (patch.on === undefined && patch.brightness > 0) next.on = true;
  }
  if (patch.mirek !== undefined) next.mirek = patch.mirek;
  if (patch.xy !== undefined) {
    next.xy = { x: patch.xy.x, y: patch.xy.y };
    next.mirek = null;
  }
  return next;
}

function roomLightIds(house: House, roomId: string): Set<string> {
  const room = house.rooms.find((candidate) => candidate.id === roomId);
  return new Set(room?.lightIds ?? []);
}
