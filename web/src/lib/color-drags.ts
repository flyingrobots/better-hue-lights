import type { House, HouseLight, WriteResult } from "./api";
import type { ColorChoice } from "./color-picker";
import type { Change, Held, HouseStore, Notices } from "./house-store";
import { lightsIn } from "./house-view";
import { createLiveWriter, type LiveWriter } from "./live-writer";
import { patchLight, patchRoomColor, type LightPatch } from "./optimistic-house";

/** The shortest gap between bridge writes while a color or warmth slider moves. */
const LIVE_WRITE_MS = 150;

export type ColorDragApi = {
  putLight: (id: string, patch: Record<string, unknown>) => Promise<WriteResult>;
  putRoom: (id: string, patch: Record<string, unknown>) => Promise<WriteResult>;
};

export type ColorDragPorts = {
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  notices: Notices;
};

/** Each key names what is dragged: `light:<id>` or `room:<id>`. */
export type ColorDrags = {
  move: (key: string, choice: ColorChoice) => void;
  commit: (key: string, choice: ColorChoice) => void;
  cancel: (key: string) => void;
};

type Drag = {
  /** Decided when the drag starts, so an earlier preview cannot change it. */
  turnOn: boolean;
  change: Change | null;
  held: Held;
  writer: LiveWriter<ColorChoice>;
};

/** Writes a color while its slider moves. The picker being dragged stays usable, and other writes to its lamps wait. */
export function createColorDrags(store: HouseStore, api: ColorDragApi, ports: ColorDragPorts): ColorDrags {
  const drags = new Map<string, Drag>();

  function open(key: string): Drag | null {
    const known = drags.get(key);
    if (known !== undefined) return known;
    const current = store.house.value;
    if (current === null || store.blocked(key)) return null;
    const drag: Drag = {
      turnOn: targets(key, current).every((light) => !light.on),
      change: null,
      held: store.hold(key, null, "drag"),
      writer: createLiveWriter<ColorChoice>({
        intervalMs: LIVE_WRITE_MS,
        now: ports.now,
        setTimer: ports.setTimer,
        send: (choice, final) => send(key, drag, choice, final),
        settled: () => {
          drags.delete(key);
          if (drag.change !== null) store.keepEcho(key, drag.change);
          drag.held.release();
        },
      }),
    };
    drags.set(key, drag);
    return drag;
  }

  function show(key: string, drag: Drag, choice: ColorChoice): void {
    const patch = colorPatch(drag, choice);
    drag.change = (current) => (key.startsWith("light:") ? patchLight(current, key.slice(6), patch) : patchRoomColor(current, key.slice(5), patch));
    drag.held.show(drag.change);
  }

  async function send(key: string, drag: Drag, choice: ColorChoice, final: boolean): Promise<void> {
    show(key, drag, choice);
    const shown = drag.change;
    const patch = colorPatch(drag, choice);
    try {
      const result = key.startsWith("light:") ? await api.putLight(key.slice(6), patch) : await api.putRoom(key.slice(5), patch);
      store.accept(result.house);
      if (final) ports.notices.warned(result.warnings);
    } catch (cause) {
      if (final) {
        if (drag.change === shown) drag.change = null;
        ports.notices.failed("Could not update the lights", cause);
      }
      throw cause;
    }
  }

  return {
    move: (key, choice) => open(key)?.writer.move(choice),
    commit(key, choice) {
      const drag = open(key);
      if (drag === null) return;
      // Show it before the write starts, so an earlier preview's answer cannot move the slider back.
      show(key, drag, choice);
      drag.writer.commit(choice);
    },
    cancel: (key) => drags.get(key)?.writer.cancel(),
  };
}

function targets(key: string, house: House): HouseLight[] {
  if (key.startsWith("light:")) return house.lights.filter((light) => light.id === key.slice(6));
  const room = house.rooms.find((candidate) => candidate.id === key.slice(5));
  return room === undefined ? [] : lightsIn(house, room);
}

/** Turns lamps on only when the whole target is dark, so a partly lit room keeps its dark lamps dark. */
function colorPatch(drag: Drag, choice: ColorChoice): LightPatch {
  return drag.turnOn ? { ...choice, on: true } : { ...choice };
}
