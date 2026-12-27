import type { Space } from "./api";
import type { HouseControl } from "./house-control";
import type { SpaceList } from "./space-list";

/** Shows a message with an Undo button, and returns what takes it away. */
export type OfferUndo = (title: string, undo: () => void) => () => void;

export type SpaceTaps = {
  choose: (space: Space) => Promise<void>;
  undo: () => Promise<void>;
};

/** Applies spaces, and offers to take the last one back. The server holds one undo, so at most one message offers it. */
export function createSpaceTaps(control: Pick<HouseControl, "applySpace" | "undoSpace">, list: SpaceList, offer: OfferUndo): SpaceTaps {
  let withdraw = (): void => undefined;

  async function undo(): Promise<void> {
    const undone = await control.undoSpace();
    await list.load();
    // Until then the message stays, so that an undo that had to wait or failed can be pressed again.
    if (undone || list.undoable.value === null) withdraw();
  }

  return {
    undo,
    async choose(space) {
      const applied = await control.applySpace(space);
      // Also after a failure, because the bridge may have taken a part of the space.
      await list.load();
      if (!applied) return;
      withdraw();
      withdraw = offer(space.title, () => void undo());
    },
  };
}
