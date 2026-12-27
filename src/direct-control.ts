import { executeCommand, recallScene, setRoom } from "./control.ts";
import { resolveStage } from "./floorplan.ts";
import type { HueControl } from "./hue-control.ts";
import type { HueSession } from "./hue-session.ts";
import type { LampOwner } from "./lamp-owner.ts";
import { requireSafe, withId, type PatternLibrary } from "./pattern-library.ts";
import { publicHouse } from "./public-house.ts";
import { resolveSpace, type Spaces } from "./space-mode.ts";
import type { SpaceUndo } from "./space-undo.ts";

export type DirectPorts = {
  /** Throws when no bridge is paired. */
  open: () => HueSession;
  lamps: LampOwner;
  spaces: Spaces;
  spaceUndo: SpaceUndo;
  patterns: PatternLibrary;
};

/** Does everything in this process, for when no web server is running. */
export function directControl({ open, lamps, spaces, spaceUndo, patterns }: DirectPorts): HueControl {
  return {
    house: async () => publicHouse(await open().snapshot(), lamps),
    setRoom: async (room, on, brightness, durationMs) => {
      const session = open();
      return setRoom(lamps, session, await session.snapshot(), room, on, brightness, durationMs);
    },
    recallScene: async (scene, room, durationMs) => {
      const session = open();
      return recallScene(lamps, session, await session.snapshot(), scene, room, durationMs);
    },
    startEffect: async (room, animation) => lamps.startEffect(open(), room, animation),
    stopEffect: lamps.stopEffect,
    run: async (text) => executeCommand(lamps, open(), text),
    spaces: async () => (await spaces.list(await open().snapshot())).map(({ id, title, detail }) => ({ id, title, detail })),
    applySpace: async (query) => {
      const session = open();
      const space = resolveSpace(query, await spaces.list(await session.snapshot()));
      return { space: space.title, warnings: await spaceUndo.apply(lamps, session, space) };
    },
    startPattern: async (settings) => {
      const session = open();
      const stage = resolveStage(settings.stage, await lamps.spatial.stages(session));
      return lamps.startPattern(session, { ...settings, stage: stage.id });
    },
    stopPattern: lamps.stopPattern,
    patterns: patterns.list,
    previewPattern: async (draft) => {
      requireSafe(withId(draft));
      throw new Error("the web server is not running, so there is no page to show the preview on; save the pattern or start the server");
    },
    savePattern: patterns.save,
    deletePattern: patterns.remove,
    signal: async (request) => lamps.signal(open(), request),
  };
}
