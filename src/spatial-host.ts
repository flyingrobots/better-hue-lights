import { endAnimation, stopRoomAnimation } from "./control.ts";
import { createEntertainment } from "./entertainment.ts";
import { fileFloorplan } from "./floorplan.ts";
import { openHueDtls } from "./hue-dtls.ts";
import { createSpatialEngine } from "./spatial-engine.ts";

const ports = {
  now: () => performance.now(),
  setTimer: (run: () => void, ms: number) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  log: console.error,
};

/** The paired bridge's one stream. */
export const bridgeEntertainment = createEntertainment({ ...ports, openLink: openHueDtls, freeLamps: stopRoomAnimation });

export const bridgeSpatial = createSpatialEngine({
  ...ports,
  entertainment: bridgeEntertainment,
  floorplan: fileFloorplan(),
  endAnimation,
  seed: () => Math.floor(Math.random() * 2 ** 31),
});
