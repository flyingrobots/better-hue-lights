import { defaultConfigDir, floorplanPath, patternsPath } from "./config-dir.ts";
import { fileFloorplan } from "./floorplan.ts";
import { openHueDtls } from "./hue-dtls.ts";
import { wireLamps, type LampOwner } from "./lamp-owner.ts";
import { createPatternLibrary, filePatternStore } from "./pattern-library.ts";

/** The owner of the paired bridge's lamps, on this machine's clock, network and files. A process needs exactly one. */
export function openLamps(configDir = defaultConfigDir()): LampOwner {
  return wireLamps({
    now: () => performance.now(),
    setTimer: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    log: console.error,
    seed: () => Math.floor(Math.random() * 2 ** 31),
    openLink: openHueDtls,
    floorplan: fileFloorplan(floorplanPath(configDir)),
    recipes: createPatternLibrary(filePatternStore(patternsPath(configDir))).list,
  }).owner;
}
