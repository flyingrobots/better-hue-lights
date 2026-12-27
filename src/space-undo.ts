import type { House, HouseLight } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import type { LampOwner } from "./lamp-owner.ts";
import { restoreLamps } from "./lamp-restore.ts";
import { matchesHouse } from "./space-match.ts";
import { applySpace, planSpace, type Space } from "./space-mode.ts";

const FADE_MS = 400;

/** The house as it was before a space. */
type Before = {
  spaceId: string;
  title: string;
  lights: readonly HouseLight[];
  /** False while the space is on its way, and still false when the bridge refused some of it. */
  applied: boolean;
};

export type SpaceUndo = {
  /** The space that can be undone, or null. */
  offer: () => { title: string } | null;
  /** Remembers every lamp, then applies the space. Returns what went wrong, each problem once. */
  apply: (lamps: LampOwner, session: HueSession, space: Space) => Promise<string[]>;
  /** Puts every lamp back to how it was before the last space. Throws when there is nothing to undo. */
  putBack: (lamps: LampOwner, session: HueSession) => Promise<string[]>;
};

/** Remembers one house, in memory. The next space replaces it. */
export function createSpaceUndo(): SpaceUndo {
  let saved: Before | null = null;

  function last(): Before {
    if (saved === null) throw new Error("nothing to undo");
    return saved;
  }

  return {
    offer: () => (saved === null ? null : { title: saved.title }),

    // The lamps are read inside the write, when an effect or a pattern has already given them back.
    apply: (lamps, session, space) => lamps.write("all", async () => {
      const house = await session.refreshLights();
      if (planSpace(space.actions, house).length > 0 && !repeats(saved, space, house)) {
        saved = { spaceId: space.id, title: space.title, lights: house.lights, applied: false };
      }
      const warnings = await applySpace(session, house, space);
      if (saved !== null) saved.applied = true;
      return warnings;
    }),

    async putBack(lamps, session) {
      // Asked before the write, so that a request with nothing to undo ends no effect.
      last();
      return lamps.write("all", async () => {
        const problems = await restoreLamps(session, last().lights, FADE_MS);
        // A bridge that has stopped answering fails here, and the undo is still there to try again.
        await session.refreshLights();
        saved = null;
        return problems;
      });
    },
  };
}

/** True for a second tap on a space, which must not replace the house from before the first. */
function repeats(saved: Before | null, space: Space, house: House): boolean {
  if (saved?.spaceId !== space.id) return false;
  // A silent lamp does not follow a space, so what it reports says nothing about one.
  return !saved.applied || matchesHouse(space.actions, { rooms: house.rooms, lights: house.lights.filter((light) => light.reachable !== false) });
}
