import type { House, HouseLight } from "./house.ts";
import type { BridgeEvent } from "./hue-events.ts";

type SceneStatus = { id: string; active: boolean; dynamic: boolean };

export type HouseDiff =
  | { kind: "same" }
  | { kind: "patch"; lights: HouseLight[]; scenes: SceneStatus[] }
  /** Rooms, light details, or scene contents differ, so a patch cannot describe it. */
  | { kind: "structure" };

/** Returns the same house object when no event changes it. `devices` maps a light id to the device that owns it. */
export function applyHouseEvents(house: House, events: readonly BridgeEvent[], devices: ReadonlyMap<string, string>): House {
  let next = house;
  for (const event of events) {
    if (event.kind === "light") {
      const { kind: _kind, id, ...change } = event;
      next = changeLights(next, (light) => light.id === id, change);
    } else if (event.kind === "zigbee") {
      next = changeLights(next, (light) => devices.get(light.id) === event.deviceId, { reachable: event.reachable });
    } else if (event.kind === "scene" && next.scenes.some((scene) => scene.id === event.id && !sameStatus(scene, event))) {
      const { active, dynamic } = event;
      next = { ...next, scenes: next.scenes.map((scene) => (scene.id === event.id ? { ...scene, active, dynamic } : scene)) };
    }
  }
  return next;
}

/**
 * Compares the group power the bridge reported with the lamps held here. A group event does not say which lamps changed,
 * and it can arrive late, so it is used as a check and never copied onto the lamps.
 */
export function groupsDisagree(house: House, power: ReadonlyMap<string, boolean>): boolean {
  for (const [groupId, on] of power) {
    const room = house.rooms.find((candidate) => candidate.groupedLightId === groupId);
    if (room === undefined && groupId !== house.homeGroupedLightId) continue;
    const lamps = room === undefined ? house.lights : house.lights.filter((light) => room.lightIds.includes(light.id));
    if (lamps.length > 0 && lamps.some((light) => light.on) !== on) return true;
  }
  return false;
}

export function diffHouse(before: House, after: House): HouseDiff {
  if (before === after) return { kind: "same" };
  if ((before.rooms !== after.rooms || before.scenes !== after.scenes) && structureOf(before) !== structureOf(after)) return { kind: "structure" };
  const old = new Map(before.lights.map((light) => [light.id, light]));
  if (old.size !== after.lights.length || after.lights.some((light) => fixedPart(light) !== fixedPart(old.get(light.id)))) return { kind: "structure" };
  const lights = after.lights.filter((light) => old.get(light.id) !== light && JSON.stringify(old.get(light.id)) !== JSON.stringify(light));
  const was = new Map(before.scenes.map((scene) => [scene.id, scene]));
  const scenes = after.scenes.filter((scene) => !sameStatus(scene, was.get(scene.id))).map(({ id, active, dynamic }) => ({ id, active, dynamic }));
  return lights.length === 0 && scenes.length === 0 ? { kind: "same" } : { kind: "patch", lights, scenes };
}

function sameStatus(a: SceneStatus, b: SceneStatus | undefined): boolean {
  return a.active === b?.active && a.dynamic === b.dynamic;
}

function changeLights(house: House, matches: (light: HouseLight) => boolean, change: Partial<HouseLight>): House {
  let changed = false;
  const lights = house.lights.map((light) => {
    if (!matches(light)) return light;
    const next = { ...light, ...change };
    if (JSON.stringify(next) === JSON.stringify(light)) return light;
    changed = true;
    return next;
  });
  return changed ? { ...house, lights } : house;
}

function structureOf(house: House): string {
  return JSON.stringify([house.homeGroupedLightId, house.rooms, house.scenes.map(({ active: _active, dynamic: _dynamic, ...scene }) => scene)]);
}

function fixedPart(light: HouseLight | undefined): string {
  if (light === undefined) return "";
  return JSON.stringify([light.name, light.roomName, light.color, light.mirekMin, light.mirekMax]);
}
