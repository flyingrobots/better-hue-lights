import { patchLight, patchRoomBrightness, patchSpace } from "./optimistic-house";
import type { HouseLight, HouseRoom, Space, WriteResult } from "./api";
import { createColorDrags, type ColorDragApi, type ColorDrags } from "./color-drags";
import { createHouseStore, type HouseStore, type HouseStorePorts } from "./house-store";
import { createMovingLight, type MovingLight, type MovingLightApi } from "./moving-light";
import { createRoomSwitch, type RoomMemory } from "./room-switch";
import { createScenePreviews, type ScenePreviewApi, type ScenePreviews } from "./scene-previews";
import { createTypedCommand, type TypedCommandApi } from "./typed-command";

export type HouseApi = ColorDragApi & MovingLightApi & ScenePreviewApi & TypedCommandApi & { applySpace: (id: string) => Promise<WriteResult> };

/** Everything the page can do to the lamps. */
export type HouseControl = {
  store: HouseStore;
  moving: MovingLight;
  previews: ScenePreviews;
  colors: ColorDrags;
  runCommand: (text: string) => Promise<boolean>;
  toggleRoom: (room: HouseRoom) => Promise<void>;
  toggleLight: (light: HouseLight) => Promise<void>;
  dimRoom: (room: HouseRoom, brightness: number) => Promise<void>;
  dimLight: (light: HouseLight, brightness: number) => Promise<void>;
  applySpace: (space: Space) => Promise<void>;
};

export function createHouseControl(api: HouseApi, memory: RoomMemory, ports: HouseStorePorts): HouseControl {
  const { notices } = ports;
  const store = createHouseStore(ports);
  const moving = createMovingLight(store, api, notices);
  const previews = createScenePreviews(store, moving, api, notices);
  return {
    store,
    moving,
    previews,
    colors: createColorDrags(store, api, ports),
    runCommand: createTypedCommand(store, api, notices),
    toggleRoom: createRoomSwitch(store, { moving, previews }, api, memory).toggle,
    async toggleLight(light) {
      const on = !light.on;
      await store.write(`light:${light.id}`, (current) => patchLight(current, light.id, { on }), () => api.putLight(light.id, { on }));
    },
    async dimRoom(room, brightness) {
      await store.write(`room:${room.id}`, (current) => patchRoomBrightness(current, room.id, brightness), () => api.putRoom(room.id, { brightness }));
    },
    async dimLight(light, brightness) {
      await store.write(`light:${light.id}`, (current) => patchLight(current, light.id, { brightness }), () => api.putLight(light.id, { brightness }));
    },
    async applySpace(space) {
      await store.write("space", (current) => patchSpace(current, space.actions), () => api.applySpace(space.id));
    },
  };
}
