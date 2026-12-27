import { effectPatch } from "../../../src/bulb-effects";
import { patchLight, patchRoomBrightness, patchRoomEffect, patchSpace } from "./optimistic-house";
import type { HouseLight, HouseRoom, Space, WriteResult } from "./api";
import { createColorDrags, type ColorDragApi, type ColorDrags } from "./color-drags";
import { createHouseStore, type HouseStore, type HouseStorePorts } from "./house-store";
import { createMovingLight, type MovingLight, type MovingLightApi } from "./moving-light";
import { createRoomSwitch, type RoomMemory } from "./room-switch";
import { createScenePreviews, type ScenePreviewApi, type ScenePreviews } from "./scene-previews";
import { createTypedCommand, type TypedCommandApi } from "./typed-command";

export type HouseApi = ColorDragApi & MovingLightApi & ScenePreviewApi & TypedCommandApi & {
  applySpace: (id: string) => Promise<WriteResult>;
  undoSpace: () => Promise<WriteResult>;
  setRoomEffect: (id: string, effect: string) => Promise<WriteResult>;
};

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
  /** Effects the bulbs run by themselves. `no_effect` ends one. */
  setLightEffect: (light: HouseLight, effect: string) => Promise<void>;
  setRoomEffect: (room: HouseRoom, effect: string) => Promise<void>;
  /** Both are true once the server has done it, and false when another change is under way or it failed. */
  applySpace: (space: Space) => Promise<boolean>;
  undoSpace: () => Promise<boolean>;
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
    runCommand: createTypedCommand(store, api),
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
    async setLightEffect({ id }, effect) {
      // The bulb keeps its level, and that must not be a step of an effect the server runs.
      if (!(await moving.settle({ lightIds: [id] }))) return;
      const light = store.house.value?.lights.find((candidate) => candidate.id === id);
      if (light === undefined) return;
      const patch = effectPatch(light, effect);
      await store.write(`light:${id}`, (current) => patchLight(current, id, patch), () => api.putLight(id, patch));
    },
    async setRoomEffect(room, effect) {
      await store.write(`room:${room.id}`, (current) => patchRoomEffect(current, room.id, effect), () => api.setRoomEffect(room.id, effect));
    },
    applySpace: (space) => store.write("space", (current) => patchSpace(current, space.actions), () => api.applySpace(space.id)),
    undoSpace() {
      // Otherwise the space would stay on screen for a moment after it is undone.
      store.forgetEchoes();
      return store.write("space", null, api.undoSpace);
    },
  };
}
