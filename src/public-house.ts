import type { ActiveAnimation } from "./effect-engine.ts";
import type { House } from "./house.ts";
import type { LampOwner } from "./lamp-owner.ts";
import { thumbUrl } from "./scene-thumbs.ts";
import type { SpatialStatus } from "./spatial-engine.ts";

export type PublicHouse = House & { activeAnimation: ActiveAnimation | null; activeSpatial: SpatialStatus | null };

/** The house as a browser or an agent gets it: with what is running in it, and without a signal that is over in a moment. */
export function publicHouse(house: House, { effects, spatial, steady }: Pick<LampOwner, "effects" | "spatial" | "steady">): PublicHouse {
  return {
    ...steady(house),
    activeAnimation: effects.status(),
    activeSpatial: spatial.status(),
    scenes: house.scenes.map((scene) => ({ ...scene, thumbUrl: thumbUrl(scene) })),
  };
}
