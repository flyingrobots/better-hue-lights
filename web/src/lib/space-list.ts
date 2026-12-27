import { ref, type Ref } from "vue";
import type { Space, SpaceAction, SpaceListing } from "./api";
import type { Notices } from "./house-store";

export type SpaceSave = { id?: string; title: string } & ({ actions: SpaceAction[] } | { current: true });

export type SpaceListApi = {
  fetchSpaces: () => Promise<SpaceListing>;
  saveSpace: (save: SpaceSave) => Promise<Space[]>;
  deleteSpace: (id: string) => Promise<Space[]>;
};

export type SpaceList = {
  spaces: Readonly<Ref<Space[]>>;
  /** The space the server can take back. */
  undoable: Readonly<Ref<SpaceListing["canUndoSpace"]>>;
  /** A change is being saved, and another one has to wait. */
  saving: Readonly<Ref<boolean>>;
  load: () => Promise<void>;
  /** True once the server has the change. */
  save: (save: SpaceSave) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
};

/** The saved spaces and changes to them. Applying one is a write to the lamps, which the house store does. */
export function createSpaceList(api: SpaceListApi, notices: Notices): SpaceList {
  const spaces = ref<Space[]>([]);
  const undoable = ref<SpaceListing["canUndoSpace"]>(null);
  const saving = ref(false);

  async function change(failure: string, work: () => Promise<Space[]>): Promise<boolean> {
    if (saving.value) return false;
    saving.value = true;
    try {
      spaces.value = await work();
      return true;
    } catch (cause) {
      notices.failed(failure, cause);
      return false;
    } finally {
      saving.value = false;
    }
  }

  return {
    spaces,
    undoable,
    saving,
    async load() {
      try {
        const listing = await api.fetchSpaces();
        spaces.value = listing.spaces;
        undoable.value = listing.canUndoSpace;
      } catch (cause) {
        notices.failed("Could not read the spaces", cause);
      }
    },
    save: (save) => change("Could not save the space", () => api.saveSpace(save)),
    remove: (id) => change("Could not delete the space", () => api.deleteSpace(id)),
  };
}
