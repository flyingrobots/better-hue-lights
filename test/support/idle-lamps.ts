import { wireLamps, type LampOwner, type LampPorts } from "../../src/lamp-owner.ts";

/** Real engines whose clock stands still, with nothing running. */
export function idleLamps(ports: Partial<LampPorts> = {}): LampOwner {
  return wireLamps({
    now: () => 0,
    setTimer: () => () => undefined,
    log: () => undefined,
    seed: () => 7,
    openLink: () => Promise.reject(new Error("no stream here")),
    recipes: async () => [],
    floorplan: { read: async () => null, write: async () => undefined },
    ...ports,
  }).owner;
}
