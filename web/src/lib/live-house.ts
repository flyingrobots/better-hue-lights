import type { House, HousePatch } from "./api";
import type { RoomSceneState } from "./scene-audition";

type Change = (house: House) => House;

export function mergeHousePatch(house: House, patch: HousePatch): House {
  const lights = new Map(patch.lights.map((light) => [light.id, light]));
  const scenes = new Map(patch.scenes.map((scene) => [scene.id, scene]));
  return {
    ...house,
    revision: patch.revision,
    lights: house.lights.map((light) => lights.get(light.id) ?? light),
    scenes: scenes.size === 0 ? house.scenes : house.scenes.map((scene) => ({ ...scene, ...scenes.get(scene.id) })),
  };
}

/** True when an answer was read before a change that is already on screen. */
export function isOlder(answer: { revision?: number }, shown: { revision?: number }): boolean {
  return answer.revision !== undefined && shown.revision !== undefined && answer.revision < shown.revision;
}

/**
 * Moves each room's active scene when the bridge changes it. A room with an uncommitted preview is left alone. So is a
 * room whose shown scene is not the one that ended, which is what cancelling a preview looks like from the bridge.
 */
export function followBridgeScenes(states: Record<string, RoomSceneState>, before: House, after: House): Record<string, RoomSceneState> {
  if (before.scenes === after.scenes) return states;
  let next = states;
  for (const room of after.rooms) {
    const state = states[room.id];
    if (state === undefined || state.previewSceneId !== null) continue;
    const was = activeSceneIn(before, room.id);
    const now = activeSceneIn(after, room.id);
    if (was === now || state.activeSceneId === now) continue;
    if (now === null && state.activeSceneId !== was) continue;
    next = { ...next, [room.id]: { ...state, activeSceneId: now } };
  }
  return next;
}

function activeSceneIn(house: House, roomId: string): string | null {
  return house.scenes.find((scene) => scene.roomId === roomId && scene.active)?.id ?? null;
}

export type EchoHold = {
  keep: (key: string, change: Change) => void;
  apply: Change;
  clear: () => void;
};

/**
 * Keeps a finished write on screen a moment longer. The bridge reports the steps of a drag up to a second late, and
 * without this the slider would jump back through them.
 */
export function createEchoHold(ports: {
  holdMs: number;
  setTimer: (run: () => void, ms: number) => () => void;
  expired: () => void;
}): EchoHold {
  const held = new Map<string, { change: Change; stop: () => void }>();
  return {
    keep(key, change) {
      held.get(key)?.stop();
      // Deleting first puts the newest write last, so it wins.
      held.delete(key);
      const stop = ports.setTimer(() => {
        held.delete(key);
        ports.expired();
      }, ports.holdMs);
      held.set(key, { change, stop });
    },
    apply: (house) => [...held.values()].reduce((next, { change }) => change(next), house),
    clear() {
      for (const { stop } of held.values()) stop();
      held.clear();
    },
  };
}
