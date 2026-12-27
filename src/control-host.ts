import { defaultConfigDir, patternsPath, spacesPath } from "./config-dir.ts";
import { directControl } from "./direct-control.ts";
import { shareControl, type HueControl } from "./hue-control.ts";
import type { HueSession } from "./hue-session.ts";
import type { LampOwner } from "./lamp-owner.ts";
import { createPatternLibrary, filePatternStore } from "./pattern-library.ts";
import { findServer, serverUrl } from "./server-client.ts";
import { createSpaces, fileSpaceStore } from "./space-mode.ts";
import { createSpaceUndo } from "./space-undo.ts";

/** Control for a program that comes and goes: through this machine's web server when it is up, else straight to the bridge. */
export function openControl(open: () => HueSession, lamps: LampOwner, configDir = defaultConfigDir()): HueControl {
  return shareControl({
    findServer: () => findServer(serverUrl(process.env.BETTER_HUE_LIGHTS_URL)),
    direct: directControl({
      open, lamps,
      spaces: createSpaces(fileSpaceStore(spacesPath(configDir))),
      spaceUndo: createSpaceUndo(),
      patterns: createPatternLibrary(filePatternStore(patternsPath(configDir))),
    }),
    endOwn: lamps.stopMotion,
  });
}
