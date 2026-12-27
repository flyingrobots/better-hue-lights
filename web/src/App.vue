<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { toast, Toaster } from "vue-sonner";
import * as api from "@/lib/api";
import CommandDialog from "@/components/CommandDialog.vue";
import FloorplanStage from "@/components/FloorplanStage.vue";
import RoomsPage from "@/components/RoomsPage.vue";
import SettingsPage from "@/components/SettingsPage.vue";
import SpaceDialog from "@/components/SpaceDialog.vue";
import SpacesPage from "@/components/SpacesPage.vue";
import { describePattern } from "@/lib/floorplan";
import { createHouseControl } from "@/lib/house-control";
import type { Notices } from "@/lib/house-store";
import { createPatternList } from "@/lib/pattern-list";
import { parsePickerStyle } from "@/lib/picker-style";
import { parseRoomRestoreMap } from "@/lib/room-power";
import { createRoomsView } from "@/lib/rooms-view";
import { parseScenePins } from "@/lib/scene-pins";
import { createSliderDrafts } from "@/lib/slider-drafts";
import { createSpaceList } from "@/lib/space-list";
import { createSpaceTaps } from "@/lib/space-taps";
import { storedValue } from "@/lib/stored-value";
import { applyTheme, readTheme, watchSystemTheme, type ThemeChoice } from "@/lib/theme";
import { briefError, warningNotice } from "@/lib/warnings";

const PAGES = ["spaces", "rooms", "floorplan", "settings"] as const;
type Page = (typeof PAGES)[number];

const PAGE_KEYS: Readonly<Record<string, Page>> = { "1": "spaces", "2": "rooms", "3": "settings", "4": "floorplan" };
const TOAST_MS = 4000;
const UNDO_TOAST_MS = 10_000;
const ROOM_HASH = "#room=";

const notices: Notices = {
  failed(title, cause) {
    const detail = cause instanceof Error ? briefError(cause.message) : null;
    toast.error(title, detail === null || detail === title ? { duration: TOAST_MS } : { description: detail, duration: TOAST_MS });
  },
  warned(warnings) {
    const notice = warningNotice(warnings);
    if (notice !== null) toast.warning(notice, { duration: TOAST_MS });
  },
};

const lastRoom = storedValue("better-hue-lights-room", (text) => text, (id) => id ?? "");
const control = createHouseControl(api, storedValue("better-hue-lights-room-restore", parseRoomRestoreMap, JSON.stringify), {
  now: () => performance.now(),
  setTimer: startTimer,
  notices,
});
const { store, moving, previews } = control;
const { house, rooms, writing, runningEffect, runningPattern } = store;
const spaceList = createSpaceList(api, notices);
const { spaces, undoable } = spaceList;
const patternList = createPatternList(api, notices);
const { preview: patternPreview } = patternList;
const spaceTaps = createSpaceTaps(control, spaceList, (title, undo) => {
  const id = toast.success(`Applied "${title}"`, {
    duration: UNDO_TOAST_MS,
    action: {
      label: "Undo",
      onClick(event) {
        // The message closes once the undo is done, and not on the press.
        event.preventDefault();
        undo();
      },
    },
  });
  return () => void toast.dismiss(id);
});
const view = createRoomsView(control, {
  pins: storedValue("better-hue-lights-pinned-scenes", parseScenePins, JSON.stringify),
  pickerStyle: storedValue("better-hue-lights-picker-style", parsePickerStyle, (style) => style),
  lastRoom: { read: () => roomInHash() ?? lastRoom.read(), save: rememberRoom },
  drafts: createSliderDrafts({ setTimer: startTimer, isWriting: store.isWriting }),
});

const loading = ref(true);
const page = ref<Page>("spaces");
const theme = ref<ThemeChoice>("system");
const toasterTheme = ref<"light" | "dark">("light");
const commandOpen = ref(false);
/** The space being named or edited. A null space means the current state is being saved as a new one. */
const spaceTarget = ref<{ space: api.Space | null } | null>(null);

let stopThemeWatch: (() => void) | null = null;
let stopFollowing: (() => void) | null = null;

const silentLights = computed(() => house.value?.lights.filter((light) => light.reachable === false) ?? []);
const problem = computed(() => silentLights.value.length > 0);
/** The effect to show in the pill: any that the Effects buttons on screen do not already show. */
const effectElsewhere = computed(() => {
  const effect = runningEffect.value;
  if (effect === null) return null;
  const onScreen = page.value === "rooms" && view.tab.value === "scenes" && view.room.value?.id === effect.roomId;
  return onScreen ? null : effect;
});

function startTimer(run: () => void, ms: number): () => void {
  const timer = window.setTimeout(run, ms);
  return () => window.clearTimeout(timer);
}

async function load(): Promise<void> {
  loading.value = house.value === null;
  view.retryThumbs();
  try {
    store.accept(await api.fetchHouse());
  } catch (cause) {
    notices.failed("Could not read the house", cause);
  } finally {
    loading.value = false;
  }
}

function followBridge(): () => void {
  return api.followHouse({
    ...store.feed,
    preview: patternList.show,
    patterns: patternList.accept,
    house(next) {
      void spaceList.load();
      void patternList.load();
      view.retryThumbs();
      store.feed.house(next);
    },
  });
}

function roomInHash(): string | null {
  if (!location.hash.startsWith(ROOM_HASH)) return null;
  const id = decodeURIComponent(location.hash.slice(ROOM_HASH.length));
  return id.length > 0 ? id : null;
}

function rememberRoom(id: string): void {
  lastRoom.save(id);
  const hash = `${ROOM_HASH}${encodeURIComponent(id)}`;
  if (location.hash !== hash) history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
}

function syncToasterTheme(): void {
  toasterTheme.value = document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function setTheme(choice: ThemeChoice): void {
  theme.value = choice;
  applyTheme(choice);
  syncToasterTheme();
}

async function showPage(next: Page): Promise<void> {
  if (page.value === "rooms" && next !== "rooms" && !(await view.revertPreview())) return;
  page.value = next;
}

/** Selects the room this many places further down the list, and goes round at either end. */
async function moveRoom(by: number): Promise<void> {
  const list = rooms.value;
  if (list.length === 0) return;
  const at = Math.max(0, list.findIndex((room) => room.id === view.selectedId.value));
  const room = list[(at + by + list.length) % list.length];
  if (room === undefined) return;
  await view.select(room.id);
  const button = document.querySelector<HTMLElement>(`[data-room-id="${room.id}"]`);
  button?.focus();
  button?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function onHashChange(): void {
  const id = roomInHash() ?? lastRoom.read();
  if (id === null || !rooms.value.some((room) => room.id === id)) return;
  void showPage("rooms").then(() => view.select(id));
}

function onKey(event: KeyboardEvent): void {
  // The dialog closes on Esc by itself.
  if (spaceTarget.value !== null) return;
  const act = keyAction(event);
  if (act === null) return;
  event.preventDefault();
  act();
}

function keyAction({ key, target }: KeyboardEvent): (() => void) | null {
  const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
  const activating = target instanceof HTMLElement && (target.tagName === "BUTTON" || target.tagName === "A");
  const room = page.value === "rooms" ? view.room.value : null;
  const previewing = room !== null && previews.stateOf(room.id).previewSceneId !== null;
  if (key === "Escape") return previewing ? () => void view.revertPreview() : () => (commandOpen.value = !commandOpen.value);
  if (typing || commandOpen.value) return null;
  if (previewing && key === "Enter" && !activating) return view.applyPreview;
  const next = PAGE_KEYS[key];
  if (next !== undefined) return () => void showPage(next);
  if (page.value !== "rooms") return null;
  if (key === "j" || key === "ArrowDown") return () => void moveRoom(1);
  if (key === "k" || key === "ArrowUp") return () => void moveRoom(-1);
  return null;
}

watch(house, (current, previous) => {
  if (current !== null) previews.sync(current);
  if (current?.rooms !== previous?.rooms) view.reconcile();
});

// On a phone the switcher rows scroll sideways, and the selected room can be past the edge.
watch([page, view.selectedId, loading], async () => {
  await nextTick();
  document.querySelector(".room-switch.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
});

onMounted(() => {
  theme.value = readTheme();
  applyTheme(theme.value);
  syncToasterTheme();
  stopThemeWatch = watchSystemTheme(() => {
    queueMicrotask(syncToasterTheme);
    return theme.value;
  });
  window.addEventListener("keydown", onKey);
  window.addEventListener("hashchange", onHashChange);
  if (location.hash.startsWith(ROOM_HASH)) page.value = "rooms";
  window.addEventListener("pointerup", view.drafts.released);
  window.addEventListener("pointercancel", view.drafts.released);
  void load();
  void spaceList.load();
  stopFollowing = followBridge();
});

onUnmounted(() => {
  stopThemeWatch?.();
  stopFollowing?.();
  view.drafts.close();
  store.forgetEchoes();
  window.removeEventListener("pointerup", view.drafts.released);
  window.removeEventListener("pointercancel", view.drafts.released);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("hashchange", onHashChange);
});
</script>

<template>
  <div class="app">
    <nav class="topbar" aria-label="Pages">
      <div class="segment" role="group" aria-label="Main pages">
        <button type="button" :aria-pressed="page === 'spaces'" @click="showPage('spaces')">Spaces</button>
        <button type="button" :aria-pressed="page === 'rooms'" @click="showPage('rooms')">Rooms</button>
        <button type="button" :aria-pressed="page === 'floorplan'" @click="showPage('floorplan')">Floorplan</button>
      </div>
      <button
        type="button"
        class="icon-button"
        :class="{ 'needs-attention': problem }"
        :aria-label="problem ? 'Settings, lights need attention' : 'Settings'"
        @click="showPage('settings')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
        <span v-if="problem" class="attention-dot" />
      </button>
    </nav>

    <div v-if="effectElsewhere !== null" class="effect-pill">
      <span role="status"><strong>{{ effectElsewhere.animation }}</strong> in {{ effectElsewhere.room }}</span>
      <button type="button" class="ghost" :aria-label="`Stop ${effectElsewhere.animation} in ${effectElsewhere.room}`" @click="moving.stopEffect">Stop</button>
    </div>

    <div v-if="runningPattern !== null && page !== 'floorplan'" class="effect-pill">
      <span role="status"><strong>{{ describePattern(runningPattern.shader).name }}</strong> in {{ runningPattern.stage }}</span>
      <button type="button" class="ghost" :disabled="writing" :aria-label="`Stop ${describePattern(runningPattern.shader).name} in ${runningPattern.stage}`" @click="moving.stopPattern">Stop</button>
    </div>

    <!-- The page does not change by itself, because somebody may be using it. -->
    <div v-if="patternPreview !== null && page !== 'floorplan'" class="effect-pill">
      <span role="status"><span role="img" aria-label="From an agent">🤖</span> <strong>{{ patternPreview.name }}</strong> is ready to look at</span>
      <button type="button" class="ghost" :aria-label="`Show ${patternPreview.name} on the floorplan`" @click="showPage('floorplan')">Show</button>
      <button type="button" class="ghost" :aria-label="`Dismiss ${patternPreview.name}`" @click="patternList.dismiss">Dismiss</button>
    </div>

    <p v-if="loading" class="muted">Reading the bridge</p>

    <SpacesPage
      v-else-if="page === 'spaces'"
      :spaces="spaces"
      :house="house"
      :undoable="undoable"
      :disabled="writing"
      @choose="spaceTaps.choose"
      @undo="spaceTaps.undo"
      @edit="(space) => (spaceTarget = { space })"
      @save-current="spaceTarget = { space: null }"
    />

    <RoomsPage v-else-if="page === 'rooms'" :control="control" :view="view" />

    <FloorplanStage
      v-else-if="page === 'floorplan'"
      :running="runningPattern"
      :list="patternList"
      :disabled="writing"
      @start="moving.startPattern"
      @stop="moving.stopPattern"
      @failed="notices.failed"
    />

    <SettingsPage v-else :silent-lights="silentLights" :theme="theme" :disabled="writing" @theme="setTheme" @refresh="load" @command="commandOpen = true" />

    <CommandDialog :open="commandOpen" :disabled="writing" :run="control.runCommand" @close="commandOpen = false" />
    <SpaceDialog :target="spaceTarget" :rooms="rooms" :list="spaceList" @close="spaceTarget = null" />
    <Toaster :theme="toasterTheme" :mobile-offset="{ bottom: 'calc(16px + env(safe-area-inset-bottom))' }" />
  </div>
</template>
