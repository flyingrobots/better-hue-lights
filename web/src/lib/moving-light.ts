import type { ActiveAnimation, HouseRoom, SpatialSettings, SpatialStatus, WriteResult } from "./api";
import type { HouseStore, Notices } from "./house-store";
import { writeReaches } from "./lamp-overlap";

export type MovingLightApi = {
  startAnimation: (room: string, animation: string) => Promise<ActiveAnimation | null>;
  stopAnimation: () => Promise<WriteResult>;
  startSpatial: (settings: SpatialSettings) => Promise<SpatialStatus>;
  stopSpatial: () => Promise<WriteResult>;
};

export type MovingLight = {
  startEffect: (room: HouseRoom, animation: string) => Promise<void>;
  /** True once the lamps are back to how they were before the effect. A second call joins one that is under way. */
  stopEffect: () => Promise<boolean>;
  startPattern: (settings: SpatialSettings) => Promise<void>;
  /** True once the lamps are back to how they were before the pattern. */
  stopPattern: () => Promise<boolean>;
  /** Ends a pattern or an effect on these lamps first, so that what is remembered about them is not one of its colors. */
  settle: (lamps: Pick<HouseRoom, "lightIds">) => Promise<boolean>;
};

/** Starts and stops what the server runs by itself: room effects and light patterns. */
export function createMovingLight(store: HouseStore, api: MovingLightApi, notices: Notices): MovingLight {
  let stopping: Promise<boolean> | null = null;

  async function startEffect(room: HouseRoom, animation: string): Promise<void> {
    try {
      store.runningEffect.value = await api.startAnimation(room.id, animation);
    } catch (cause) {
      notices.failed("Could not start the effect", cause);
    }
  }

  function stopEffect(): Promise<boolean> {
    stopping ??= endEffect().finally(() => {
      stopping = null;
    });
    return stopping;
  }

  /** Waits for no other write, because a Stop button always has to stop. The server ends the effect in the right order. */
  async function endEffect(): Promise<boolean> {
    const effect = store.runningEffect.value;
    if (effect === null) return true;
    store.forgetEchoes();
    const work = async (): Promise<WriteResult> => {
      const answer = await api.stopAnimation();
      store.runningEffect.value = answer.house.activeAnimation ?? null;
      return answer;
    };
    return store.send(`room:${effect.roomId}`, null, work, "Could not stop the effect");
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

  async function settle({ lightIds }: Pick<HouseRoom, "lightIds">): Promise<boolean> {
    const effect = store.runningEffect.value;
    if (effect !== null && writeReaches(`room:${effect.roomId}`, lightIds, store.rooms.value)) return stopEffect();
    const pattern = store.runningPattern.value;
    if (pattern === null || !pattern.lightIds.some((id) => lightIds.includes(id))) return true;
    return stopPattern();
  }

  return { startEffect, stopEffect, startPattern, stopPattern, settle };
}
