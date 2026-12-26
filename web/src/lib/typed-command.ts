import type { House } from "./api";
import type { HouseStore, Notices } from "./house-store";

export type TypedCommandApi = { runCommand: (text: string) => Promise<{ house: House }> };

/** Runs one typed sentence. It can name any lamps, so it waits for every other write. True once the server has done it. */
export function createTypedCommand(store: HouseStore, api: TypedCommandApi, notices: Notices): (text: string) => Promise<boolean> {
  return async (text) => {
    if (store.blocked("house")) return false;
    const held = store.hold("house");
    store.forgetEchoes();
    try {
      const result = await api.runCommand(text);
      held.release();
      store.accept(result.house);
      return true;
    } catch (cause) {
      held.release();
      notices.failed("Could not run that command", cause);
      return false;
    }
  };
}
