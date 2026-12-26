import type { ActiveAnimation, House, HouseRoom, SpatialSettings, SpatialStatus, WriteResult } from "./api";
import type { HouseStore, Notices } from "./house-store";
import { writeReaches } from "./lamp-overlap";

export type MovingLightApi = {
  startAnimation: (room: string, animation: string) => Promise<ActiveAnimation | null>;
  stopAnimation: () => Promise<{ house: House }>;
  startSpatial: (settings: SpatialSettings) => Promise<SpatialStatus>;
  stopSpatial: () => Promise<WriteResult>;
};

export type MovingLight = {
  startEffect: (room: HouseRoom, animation: string) => Promise<void>;
  /** True once the lamps are back to how they were before the effect. */
  stopEffect: () => Promise<boolean>;
  startPattern: (settings: SpatialSettings) => Promise<void>;
  /** True once the lamps are back to how they were before the pattern. */
  stopPattern: () => Promise<boolean>;
  /** Ends a pattern or an effect on these lamps first, so that what is remembered about them is not one of its colors. */
  settle: (room: HouseRoom) => Promise<boolean>;
};

/** Starts and stops what the server runs by itself: room effects and light patterns. */
export function createMovingLight(store: HouseStore, api: MovingLightApi, notices: Notices): MovingLight {
  async function startEffect(room: HouseRoom, animation: string): Promise<void> {
    try {
      store.runningEffect.value = await api.startAnimation(room.id, animation);
    } catch (cause) {
      notices.failed("Could not start the effect", cause);
    }
  }

  async function stopEffect(): Promise<boolean> {
    const effect = store.runningEffect.value;
    if (effect === null) return true;
    store.forgetEchoes();
    const stopped = await store.write(`room:${effect.roomId}`, null, api.stopAnimation);
    if (stopped) store.runningEffect.value = null;
    return stopped;
  }

  async function startPattern(settings: SpatialSettings): Promise<void> {
    // New settings for the running pattern do not touch the other controls.
    const takesLamps = store.runningPattern.value?.stageId !== settings.stage;
    if (takesLamps && store.blocked("house")) return;
    const held = takesLamps ? store.hold("house") : null;
    store.forgetEchoes();
    try {
      store.showPattern(await api.startSpatial(settings));
    } catch (cause) {
      notices.failed("Could not start the pattern", cause);
    } finally {
      held?.release();
    }
  }

  async function stopPattern(): Promise<boolean> {
    store.forgetEchoes();
    const stopped = await store.write("house", null, api.stopSpatial);
    if (stopped) store.showPattern(null);
    return stopped;
  }

  async function settle(room: HouseRoom): Promise<boolean> {
    const effect = store.runningEffect.value;
    if (effect !== null && writeReaches(`room:${effect.roomId}`, room.lightIds, store.rooms.value)) return stopEffect();
    const pattern = store.runningPattern.value;
    if (pattern === null || !pattern.lightIds.some((id) => room.lightIds.includes(id))) return true;
    return stopPattern();
  }

  return { startEffect, stopEffect, startPattern, stopPattern, settle };
}
