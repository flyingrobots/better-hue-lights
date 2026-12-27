import { ref, type Ref } from "vue";
import type { House, HouseRoom, HouseScene, WriteResult } from "./api";
import type { HouseStore, Notices } from "./house-store";
import { lightsIn } from "./house-view";
import { followBridgeScenes } from "./live-house";
import type { MovingLight } from "./moving-light";
import { beginPreview, clearPreview, commitPreview, snapshotRoom, type LightSnapshot, type RoomSceneState, type RoomSnapshot } from "./scene-audition";

export type ScenePreviewApi = {
  recallScene: (id: string, dynamic?: boolean, durationMs?: number) => Promise<WriteResult>;
  restoreRoom: (id: string, lights: readonly LightSnapshot[], durationMs?: number) => Promise<WriteResult>;
};

export type ScenePreviews = {
  /** The scene shown as active and the one being previewed, for each room. */
  states: Readonly<Ref<Record<string, RoomSceneState>>>;
  stateOf: (roomId: string) => RoomSceneState;
  /** Takes the active scene of each room the page has not seen before. */
  sync: (house: House) => void;
  preview: (room: HouseRoom, scene: HouseScene) => Promise<void>;
  /** Puts the room back to how it was before the preview. False when that has to wait or failed. */
  revert: (roomId: string) => Promise<boolean>;
  /**
   * Keeps the previewed scene. The lamps show it already, so without a fade nothing is sent. With one they first go back to
   * the light from before the preview, and the bridge takes them to the scene from there.
   */
  apply: (roomId: string, fadeMs: number) => Promise<void>;
  /** Ends the preview without touching the lamps. */
  forget: (roomId: string) => void;
  /** Starts the bridge moving the scene's colors, or recalls the scene again to hold them still. */
  toggleDynamic: (room: HouseRoom, scene: HouseScene) => Promise<void>;
};

/** Tries a scene on the real lamps, and remembers how to undo it. */
export function createScenePreviews(store: HouseStore, moving: Pick<MovingLight, "settle">, api: ScenePreviewApi, notices: Notices): ScenePreviews {
  const states = ref<Record<string, RoomSceneState>>({});
  let queue: Promise<void> = Promise.resolve();

  store.onConfirmed((before, after) => {
    states.value = followBridgeScenes(states.value, before, after);
  });

  function stateOf(roomId: string): RoomSceneState {
    return states.value[roomId] ?? { activeSceneId: null, previewSceneId: null, snapshot: null };
  }

  function setState(roomId: string, state: RoomSceneState): void {
    states.value = { ...states.value, [roomId]: state };
  }

  function forget(roomId: string): void {
    if (stateOf(roomId).previewSceneId !== null) setState(roomId, clearPreview(stateOf(roomId)));
  }

  /** Previews run one after another, so each one starts from what the last one left. */
  function inTurn(work: () => Promise<void>): Promise<void> {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  }

  async function begin(room: HouseRoom, scene: HouseScene, current: House): Promise<void> {
    if (!(await moving.settle(room))) return;
    const state = stateOf(room.id);
    if (state.previewSceneId === scene.id) return;
    const committed = state.activeSceneId ?? committedSceneId(current, room.id);
    const base = state.previewSceneId === null ? { ...state, activeSceneId: committed } : state;
    const shown = store.house.value;
    const wasDynamic = (shown?.scenes ?? []).some((candidate) => candidate.id === committed && candidate.dynamic);
    const snapshot = snapshotRoom(room.id, committed, wasDynamic, lightsIn(shown, room));
    setState(room.id, beginPreview(base, scene.id, snapshot));
    const key = `room:${room.id}`;
    if (store.blocked(key)) {
      forget(room.id);
      return;
    }
    const held = store.hold(key);
    store.forgetEchoes();
    try {
      const result = await api.recallScene(scene.id);
      held.release();
      store.accept(result.house);
      notices.warned(result.warnings);
    } catch (cause) {
      held.release();
      notices.failed("Could not preview that scene", cause);
      const stored = stateOf(room.id).snapshot;
      if (stored !== null) {
        try {
          store.accept((await returnTo(stored)).house);
        } catch (restoreCause) {
          notices.failed("Could not restore the room", restoreCause);
        }
      }
      forget(room.id);
    }
  }

  function returnTo(snapshot: RoomSnapshot, durationMs?: number): Promise<WriteResult> {
    if (snapshot.dynamic && snapshot.activeSceneId !== null) return api.recallScene(snapshot.activeSceneId, true, durationMs);
    return api.restoreRoom(snapshot.roomId, snapshot.lights, durationMs);
  }

  async function fadeIn(roomId: string, sceneId: string, snapshot: RoomSnapshot, fadeMs: number): Promise<void> {
    const key = `room:${roomId}`;
    if (store.blocked(key)) return;
    const state = stateOf(roomId);
    const moves = store.house.value?.scenes.some((scene) => scene.id === sceneId && scene.dynamic) ?? false;
    // Held over both requests, so that no other write gets in between.
    const held = store.hold(key);
    store.forgetEchoes();
    let back: WriteResult | null = null;
    try {
      // At once, or the fade would start from somewhere between the two lights.
      back = await returnTo(snapshot, 0);
      const result = await api.recallScene(sceneId, moves, fadeMs);
      held.release();
      store.accept(result.house);
      notices.warned([...back.warnings, ...result.warnings]);
      setState(roomId, commitPreview(state));
    } catch (cause) {
      held.release();
      notices.failed("Could not start the fade", cause);
      if (back === null) return;
      store.accept(back.house);
      setState(roomId, clearPreview(state));
    }
  }

  async function revert(roomId: string): Promise<boolean> {
    const state = stateOf(roomId);
    if (state.previewSceneId === null) return true;
    const key = `room:${roomId}`;
    if (store.blocked(key)) return false;
    const held = store.hold(key);
    store.forgetEchoes();
    try {
      if (state.snapshot !== null) {
        const result = await returnTo(state.snapshot);
        held.release();
        store.accept(result.house);
        notices.warned(result.warnings);
      }
      setState(roomId, clearPreview(state));
      return true;
    } catch (cause) {
      notices.failed("Could not restore the room", cause);
      return false;
    } finally {
      held.release();
    }
  }

  return {
    states,
    stateOf,
    sync(house) {
      const fresh = house.rooms.filter((room) => states.value[room.id] === undefined);
      if (fresh.length === 0) return;
      const added = fresh.map((room) => [room.id, { activeSceneId: committedSceneId(house, room.id), previewSceneId: null, snapshot: null }] as const);
      states.value = { ...states.value, ...Object.fromEntries(added) };
    },
    async preview(room, scene) {
      const current = store.house.value;
      if (current === null) return;
      await inTurn(() => begin(room, scene, current));
    },
    revert,
    async apply(roomId, fadeMs) {
      const state = stateOf(roomId);
      if (state.previewSceneId === null) return;
      if (fadeMs > 0 && state.snapshot !== null) return fadeIn(roomId, state.previewSceneId, state.snapshot, fadeMs);
      setState(roomId, commitPreview(state));
    },
    forget,
    async toggleDynamic(room, scene) {
      if (store.blocked(`room:${room.id}`)) return;
      store.forgetEchoes();
      await store.write(`room:${room.id}`, null, () => api.recallScene(scene.id, !scene.dynamic));
    },
  };
}

function committedSceneId(house: House, roomId: string): string | null {
  return house.scenes.find((scene) => scene.roomId === roomId && scene.active)?.id ?? null;
}
