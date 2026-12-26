import type { HouseRoom, WriteResult } from "./api";
import type { HouseStore } from "./house-store";
import { anyOn, lightsIn } from "./house-view";
import type { MovingLight } from "./moving-light";
import { patchRoomPower, patchRoomRestore } from "./optimistic-house";
import { fitsRoom, rememberRoomOff, takeRoomOn, type RoomRestoreMap } from "./room-power";
import type { LightSnapshot } from "./scene-audition";
import type { ScenePreviews } from "./scene-previews";

export type RoomSwitchApi = {
  putRoom: (id: string, patch: Record<string, unknown>) => Promise<WriteResult>;
  restoreRoom: (id: string, lights: readonly LightSnapshot[]) => Promise<WriteResult>;
};

/** Where the light of a room that was turned off is kept, so that it survives a reload. */
export type RoomMemory = {
  read: () => RoomRestoreMap;
  save: (rooms: RoomRestoreMap) => void;
};

/** Turns a room off, or back on to how it was before. */
export function createRoomSwitch(
  store: HouseStore,
  parts: { moving: Pick<MovingLight, "settle">; previews: Pick<ScenePreviews, "forget"> },
  api: RoomSwitchApi,
  memory: RoomMemory,
): { toggle: (room: HouseRoom) => Promise<void> } {
  const isOn = (room: HouseRoom): boolean => anyOn(lightsIn(store.house.value, room));

  async function turnOff(room: HouseRoom): Promise<void> {
    if (!(await parts.moving.settle(room)) || !isOn(room)) return;
    const before = lightsIn(store.house.value, room);
    const done = await store.write(
      `room:${room.id}`,
      (current) => patchRoomPower(current, room.id, false),
      () => api.putRoom(room.id, { on: false }),
    );
    if (!done) return;
    memory.save(rememberRoomOff(memory.read(), room.id, before));
    parts.previews.forget(room.id);
  }

  async function turnOn(room: HouseRoom): Promise<void> {
    const saved = memory.read()[room.id];
    if (saved === undefined || !fitsRoom(saved, room.lightIds)) {
      await store.write(
        `room:${room.id}`,
        (current) => patchRoomPower(current, room.id, true),
        () => api.putRoom(room.id, { on: true }),
      );
      return;
    }
    const done = await store.write(
      `room:${room.id}`,
      (current) => patchRoomRestore(current, saved),
      () => api.restoreRoom(room.id, saved),
    );
    if (done) memory.save(takeRoomOn(memory.read(), room.id).next);
  }

  return {
    async toggle(room) {
      if (store.roomBusy(room)) return;
      await (isOn(room) ? turnOff(room) : turnOn(room));
    },
  };
}
