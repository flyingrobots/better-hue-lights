import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import type { HouseLight, HouseRoom, HouseScene } from "./api";
import type { HouseControl } from "./house-control";
import { lightsIn, scenesIn } from "./house-view";
import type { PickerStyle } from "./picker-style";
import { roomTabAfterSelect, type RoomTab } from "./room-selection";
import { filterScenes, pinnedFirst, togglePin, type ScenePins } from "./scene-pins";
import type { SliderDrafts } from "./slider-drafts";
import type { StoredValue } from "./stored-value";

/** A room with this many scenes or fewer is quicker to scan than to filter. */
const UNFILTERED_SCENES = 8;

/** What the Rooms screen shows. It outlives the screen, so that coming back to it shows the same room and tab. */
export type RoomsView = {
  selectedId: Readonly<Ref<string | null>>;
  room: ComputedRef<HouseRoom | null>;
  lights: ComputedRef<HouseLight[]>;
  scenes: ComputedRef<HouseScene[]>;
  tab: Ref<RoomTab>;
  colorOpen: Ref<boolean>;
  drafts: SliderDrafts;
  pickerStyle: Ref<PickerStyle>;

  /** The room's pinned scenes. */
  pins: ComputedRef<string[]>;
  togglePin: (scene: HouseScene) => void;
  query: Ref<string>;
  pinnedOnly: Ref<boolean>;
  canFilter: ComputedRef<boolean>;
  shownScenes: ComputedRef<HouseScene[]>;
  clearFilter: () => void;
  /** Thumbnails that could not be loaded, by address. */
  failedThumbs: Readonly<Ref<Record<string, true>>>;
  thumbFailed: (url: string) => void;
  retryThumbs: () => void;

  previewed: ComputedRef<HouseScene | null>;
  /** Puts the room back to how it was before the preview. False when that has to wait or failed. */
  revertPreview: () => Promise<boolean>;
  /** How long Apply takes to fade to the scene. It counts for one preview, and 0 keeps the light as it is. */
  fadeMs: Ref<number>;
  applyPreview: () => Promise<void>;

  /** Ends a preview in the room it leaves. */
  select: (id: string) => Promise<void>;
  /** Selects a room again after the list of rooms changed. */
  reconcile: () => void;
};

export type RoomsViewPorts = {
  pins: StoredValue<ScenePins>;
  pickerStyle: StoredValue<PickerStyle>;
  /** The room to open first, and where the selected one is kept. */
  lastRoom: { read: () => string | null; save: (id: string) => void };
  drafts: SliderDrafts;
};

export function createRoomsView({ store, previews }: Pick<HouseControl, "store" | "previews">, ports: RoomsViewPorts): RoomsView {
  const selectedId = ref<string | null>(null);
  const tab = ref<RoomTab>("scenes");
  const query = ref("");
  const pinnedOnly = ref(false);
  const failedThumbs = ref<Record<string, true>>({});
  const allPins = ref<ScenePins>(ports.pins.read());
  const style = ref<PickerStyle>(ports.pickerStyle.read());

  const room = computed(() => store.rooms.value.find((candidate) => candidate.id === selectedId.value) ?? store.rooms.value[0] ?? null);
  const scenes = computed(() => (room.value === null ? [] : scenesIn(store.house.value, room.value)));
  const pins = computed(() => allPins.value[room.value?.id ?? ""] ?? []);
  const canFilter = computed(() => scenes.value.length > UNFILTERED_SCENES);

  const fadeMs = ref(0);
  const previewed = computed(() => {
    if (room.value === null) return null;
    const id = previews.stateOf(room.value.id).previewSceneId;
    return id === null ? null : (scenes.value.find((scene) => scene.id === id) ?? null);
  });
  watch(previewed, (scene) => void (scene === null && (fadeMs.value = 0)), { flush: "sync" });

  async function revertPreview(): Promise<boolean> {
    const id = selectedId.value ?? room.value?.id ?? null;
    return id === null || previews.revert(id);
  }

  function clearFilter(): void {
    query.value = "";
    pinnedOnly.value = false;
  }

  async function select(id: string): Promise<void> {
    if (!store.rooms.value.some((candidate) => candidate.id === id)) return;
    if (selectedId.value !== null && selectedId.value !== id && !(await revertPreview())) return;
    if (selectedId.value !== id) clearFilter();
    tab.value = roomTabAfterSelect(selectedId.value, id, tab.value);
    selectedId.value = id;
    ports.lastRoom.save(id);
  }

  return {
    selectedId,
    room,
    lights: computed(() => (room.value === null ? [] : lightsIn(store.house.value, room.value))),
    scenes,
    tab,
    colorOpen: ref(false),
    drafts: ports.drafts,
    pickerStyle: computed({
      get: () => style.value,
      set(next) {
        style.value = next;
        ports.pickerStyle.save(next);
      },
    }),
    pins,
    togglePin(scene) {
      if (room.value === null) return;
      allPins.value = togglePin(allPins.value, room.value.id, scene.id);
      ports.pins.save(allPins.value);
    },
    query,
    pinnedOnly,
    canFilter,
    shownScenes: computed(() => {
      const ordered = pinnedFirst(scenes.value, pins.value);
      return canFilter.value ? filterScenes(ordered, { query: query.value, pinnedOnly: pinnedOnly.value, pins: pins.value }) : ordered;
    }),
    clearFilter,
    failedThumbs,
    thumbFailed(url) {
      failedThumbs.value = { ...failedThumbs.value, [url]: true };
    },
    retryThumbs() {
      failedThumbs.value = {};
    },
    previewed,
    revertPreview,
    fadeMs,
    async applyPreview() {
      if (room.value !== null) await previews.apply(room.value.id, fadeMs.value);
    },
    select,
    reconcile() {
      const list = store.rooms.value;
      const wanted = selectedId.value ?? ports.lastRoom.read();
      const match = list.find((candidate) => candidate.id === wanted) ?? list[0];
      if (match !== undefined) void select(match.id);
    },
  };
}
