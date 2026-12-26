import type { WriteResult } from "./api";
import type { HouseStore } from "./house-store";

export type TypedCommandApi = { runCommand: (text: string) => Promise<WriteResult> };

/** Runs one typed sentence. It can name any lamps, so it waits for every other write. True once the server has done it. */
export function createTypedCommand(store: HouseStore, api: TypedCommandApi): (text: string) => Promise<boolean> {
  return async (text) => {
    if (store.blocked("house")) return false;
    store.forgetEchoes();
    return store.send("house", null, () => api.runCommand(text), "Could not run that command");
  };
}
