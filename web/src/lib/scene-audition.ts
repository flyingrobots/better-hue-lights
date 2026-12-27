export type LightSnapshot = {
  id: string;
  on: boolean;
  brightness: number | null;
  xy: { x: number; y: number } | null;
  mirek: number | null;
  color: boolean;
  /** Missing in what a page stored before lamps had effects. */
  activeEffect?: string | null;
};

export type RoomSnapshot = {
  roomId: string;
  activeSceneId: string | null;
  /** The active scene was moving. Its lamps' colors were a passing moment, so going back means playing it again. */
  dynamic: boolean;
  lights: LightSnapshot[];
};

export type RoomSceneState = {
  activeSceneId: string | null;
  previewSceneId: string | null;
  snapshot: RoomSnapshot | null;
};

export type LightRestorePatch = {
  on: boolean;
  brightness?: number;
  mirek?: number;
  xy?: { x: number; y: number };
};

export function snapshotRoom(roomId: string, activeSceneId: string | null, dynamic: boolean, lights: readonly LightSnapshot[]): RoomSnapshot {
  return {
    roomId,
    activeSceneId,
    dynamic,
    lights: lights.map(snapshotLight),
  };
}

/** The part of a light that can be put back later. */
export function snapshotLight({ id, on, brightness, xy, mirek, color, activeEffect = null }: LightSnapshot): LightSnapshot {
  return { id, on, brightness, xy: xy === null ? null : { x: xy.x, y: xy.y }, mirek, color, activeEffect };
}

export function beginPreview(state: RoomSceneState, sceneId: string, snapshot: RoomSnapshot): RoomSceneState {
  if (state.previewSceneId !== null) {
    return {
      activeSceneId: state.activeSceneId,
      previewSceneId: sceneId,
      snapshot: state.snapshot,
    };
  }
  return {
    activeSceneId: state.activeSceneId,
    previewSceneId: sceneId,
    snapshot,
  };
}

export function commitPreview(state: RoomSceneState): RoomSceneState {
  if (state.previewSceneId === null) {
    return { activeSceneId: state.activeSceneId, previewSceneId: null, snapshot: null };
  }
  return { activeSceneId: state.previewSceneId, previewSceneId: null, snapshot: null };
}

export function clearPreview(state: RoomSceneState): RoomSceneState {
  return {
    activeSceneId: state.snapshot?.activeSceneId ?? state.activeSceneId,
    previewSceneId: null,
    snapshot: null,
  };
}

export function restorePatch(light: LightSnapshot): LightRestorePatch {
  if (!light.on) return { on: false };
  const patch: LightRestorePatch = { on: true };
  if (light.brightness !== null) patch.brightness = light.brightness;
  if (light.mirek !== null) patch.mirek = light.mirek;
  else if (light.color && light.xy !== null) patch.xy = { x: light.xy.x, y: light.xy.y };
  return patch;
}
