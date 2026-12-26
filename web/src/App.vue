<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { toast, Toaster } from "vue-sonner";
import {
  applySpace,
  deleteSpace,
  fetchHouse,
  fetchSpaces,
  followHouse,
  putLight,
  putRoom,
  recallScene,
  restoreRoom,
  runCommand,
  saveSpace,
  startAnimation,
  startSpatial,
  stopAnimation,
  stopSpatial,
  type ActiveAnimation,
  type House,
  type HouseLight,
  type HouseRoom,
  type HouseScene,
  type RunningPattern,
  type SceneColorShare,
  type Space,
  type SpatialSettings,
  type SpatialStatus,
  type WriteResult,
} from "@/lib/api";
import ColorPicker from "@/components/ColorPicker.vue";
import FloorplanStage from "@/components/FloorplanStage.vue";
import type { ColorChoice } from "@/lib/color-picker";
import { SHADER_NAMES } from "@/lib/floorplan";
import { parsePickerStyle, type PickerStyle } from "@/lib/picker-style";
import { lampModeLabel, lampSliderColor, lampSwatch } from "@/lib/lamp-color";
import { createEchoHold, followBridgeScenes, isOlder, mergeHousePatch } from "@/lib/live-house";
import { writeReaches } from "@/lib/lamp-overlap";
import { createLiveWriter, type LiveWriter } from "@/lib/live-writer";
import {
  patchLight,
  patchRoomBrightness,
  patchRoomColor,
  patchRoomPower,
  patchRoomRestore,
  patchSpace,
} from "@/lib/optimistic-house";
import { fitsRoom, parseRoomRestoreMap, rememberRoomOff, takeRoomOn, type RoomRestoreMap } from "@/lib/room-power";
import { roomColor, shownLights } from "@/lib/room-color";
import { roomTabAfterSelect } from "@/lib/room-selection";
import { beginPreview, clearPreview, commitPreview, snapshotRoom, type LightSnapshot, type RoomSceneState, type RoomSnapshot } from "@/lib/scene-audition";
import { filterScenes, parseScenePins, pinnedFirst, togglePin, type ScenePins } from "@/lib/scene-pins";
import { matchesHouse, spaceActions, spaceRows, type SpaceRow } from "@/lib/spaces";
import { sceneSwatch } from "@/lib/scene-style";
import { briefError, warningNotice } from "@/lib/warnings";
import { applyTheme, readTheme, watchSystemTheme, type ThemeChoice } from "@/lib/theme";

type Page = "spaces" | "rooms" | "floorplan" | "settings";
type RoomTab = "scenes" | "lights";

const animations = ["breathe", "chase", "ember", "tide", "aurora"] as const;
/** The shortest gap between bridge writes while a color or warmth slider moves. */
const LIVE_WRITE_MS = 150;
/** How long a finished write stays on screen over late reports of the steps before it. */
const ECHO_HOLD_MS = 1500;
/** Longer than the gap between a slider's release and its change event, which reads the value back from the slider. */
const DRAFT_RELEASE_MS = 300;
const PINS_KEY = "better-hue-lights-pinned-scenes";
const PICKER_STYLE_KEY = "better-hue-lights-picker-style";
/** A room with this many scenes or fewer is quicker to scan than to filter. */
const UNFILTERED_SCENES = 8;
/** Presets that stay as they are. Sleep is a preset too, but its room and brightness are a matter of taste. */
const FIXED_SPACES: readonly string[] = ["awake", "off"];
const PRESET_SPACES: readonly string[] = [...FIXED_SPACES, "sleep"];

const house = ref<House | null>(null);
const loading = ref(true);
const pending = ref<string[]>([]);
let confirmedHouse: House | null = null;
const pendingPatch = new Map<string, (current: House) => House>();
/** True while the live stream is up. Its patches can overtake the answer to a write. */
let streaming = false;
const echoHold = createEchoHold({ holdMs: ECHO_HOLD_MS, setTimer: startTimer, expired: publishHouse });
type LiveColor = {
  /** Decided when the drag starts, so an earlier preview cannot change it. */
  turnOn: boolean;
  patch: ((current: House) => House) | null;
  writer: LiveWriter<ColorChoice>;
};
/** Lights and rooms whose color is being dragged. Their own picker stays usable while it writes. */
const live = ref<string[]>([]);
const liveColors = new Map<string, LiveColor>();
const runningEffect = ref<ActiveAnimation | null>(null);
const runningPattern = ref<RunningPattern | null>(null);
const theme = ref<ThemeChoice>("system");
const toasterTheme = ref<"light" | "dark">("light");
const paletteOpen = ref(false);
const commandText = ref("");
const roomIndex = ref(0);
const selectedRoomId = ref<string | null>(null);
const drafts = ref<Record<string, number>>({});
const page = ref<Page>("spaces");
const spaces = ref<Space[]>([]);
/** The space being named or edited. A null space means the current state is being saved as a new one. */
const spaceEdit = ref<{ space: Space | null; title: string; rows: SpaceRow[] } | null>(null);
const spaceSaving = ref(false);
const confirmingDelete = ref(false);
const spaceDialog = ref<HTMLDialogElement | null>(null);
const commandDialog = ref<HTMLDialogElement | null>(null);
const failedThumbs = ref<Record<string, true>>({});
const sceneStates = ref<Record<string, RoomSceneState>>({});
const roomRestoreSnapshots = ref<RoomRestoreMap>({});
const roomTab = ref<RoomTab>("scenes");
const scenePins = ref<ScenePins>({});
const sceneQuery = ref("");
const pinnedOnly = ref(false);
const roomColorOpen = ref(false);
const pickerStyle = ref<PickerStyle>("sliders");
let auditionQueue: Promise<void> = Promise.resolve();

let stopThemeWatch: (() => void) | null = null;
let stopFollowing: (() => void) | null = null;
let stopDraftRelease: (() => void) | null = null;

const rooms = computed(() => house.value?.rooms ?? []);
const switcherGroups = computed(() =>
  [
    { title: "Rooms", rooms: rooms.value.filter((room) => room.kind === "room") },
    { title: "Zones", rooms: rooms.value.filter((room) => room.kind === "zone") },
  ].filter((group) => group.rooms.length > 0),
);
const selectedRoom = computed(() => rooms.value.find((room) => room.id === selectedRoomId.value) ?? rooms.value[0] ?? null);
/** The effect to show in the pill: any that the Effects buttons on screen do not already show. */
const effectElsewhere = computed(() => {
  const effect = runningEffect.value;
  if (effect === null) return null;
  const onScreen = page.value === "rooms" && roomTab.value === "scenes" && selectedRoom.value?.id === effect.roomId;
  return onScreen ? null : effect;
});
const silentLights = computed(() => house.value?.lights.filter((light) => light.reachable === false) ?? []);
const problem = computed(() => silentLights.value.length > 0);
const writing = computed(() => pending.value.length > 0 || live.value.length > 0);
const selectedRoomColor = computed(() => (selectedRoom.value === null ? null : roomColor(lightsIn(selectedRoom.value))));
const activeSpaces = computed(() => {
  const current = house.value;
  return current === null ? [] : spaces.value.filter((space) => matchesHouse(space.actions, current)).map((space) => space.id);
});
const roomScenes = computed(() => (selectedRoom.value === null ? [] : scenesIn(selectedRoom.value)));
const roomPins = computed(() => scenePins.value[selectedRoom.value?.id ?? ""] ?? []);
const roomPinCount = computed(() => roomScenes.value.filter((scene) => roomPins.value.includes(scene.id)).length);
const canFilterScenes = computed(() => roomScenes.value.length > UNFILTERED_SCENES);
const shownScenes = computed(() => {
  const ordered = pinnedFirst(roomScenes.value, roomPins.value);
  if (!canFilterScenes.value) return ordered;
  return filterScenes(ordered, { query: sceneQuery.value, pinnedOnly: pinnedOnly.value, pins: roomPins.value });
});
const previewScene = computed(() => {
  const room = selectedRoom.value;
  if (room === null) return null;
  const previewId = sceneState(room.id).previewSceneId;
  if (previewId === null) return null;
  return scenesIn(room).find((scene) => scene.id === previewId) ?? null;
});

function startTimer(run: () => void, ms: number): () => void {
  const timer = window.setTimeout(run, ms);
  return () => window.clearTimeout(timer);
}

function lightsIn(room: HouseRoom): HouseLight[] {
  return (house.value?.lights ?? []).filter((light) => room.lightIds.includes(light.id));
}

function scenesIn(room: HouseRoom) {
  return (house.value?.scenes ?? []).filter((scene) => scene.roomId === room.id);
}

function idleSceneState(): RoomSceneState {
  return { activeSceneId: null, previewSceneId: null, snapshot: null };
}

function sceneState(roomId: string): RoomSceneState {
  return sceneStates.value[roomId] ?? idleSceneState();
}

function setSceneState(roomId: string, state: RoomSceneState): void {
  sceneStates.value = { ...sceneStates.value, [roomId]: state };
}

function committedSceneId(room: HouseRoom, current: House): string | null {
  return current.scenes.find((scene) => scene.roomId === room.id && scene.active)?.id ?? null;
}

function syncCommittedScenes(current: House): void {
  const next = { ...sceneStates.value };
  for (const room of current.rooms) {
    if (next[room.id] !== undefined) continue;
    next[room.id] = {
      activeSceneId: committedSceneId(room, current),
      previewSceneId: null,
      snapshot: null,
    };
  }
  sceneStates.value = next;
}

function isScenePreview(room: HouseRoom, scene: HouseScene): boolean {
  return sceneState(room.id).previewSceneId === scene.id;
}

function isSceneActive(room: HouseRoom, scene: HouseScene): boolean {
  return sceneState(room.id).activeSceneId === scene.id;
}

function previewSwatch(scene: HouseScene): string {
  return scene.allocation[0]?.css ?? sceneSwatch(scene.colors);
}

function enqueueAudition(work: () => Promise<void>): Promise<void> {
  const run = auditionQueue.then(work, work);
  auditionQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function sceneShares(scene: HouseScene): SceneColorShare[] {
  return scene.allocation ?? [];
}

function shareTitle(entry: SceneColorShare): string {
  const tone = entry.kelvin === null ? `${entry.label} · ${entry.hex}` : `${entry.kelvin} K`;
  const lights = entry.lights === 1 ? "1 light" : `${entry.lights} lights`;
  return `${tone} · ${entry.percent}% (${lights})`;
}

function sceneBrightnessLabel(scene: HouseScene): string {
  return scene.brightness === null ? "" : `${Math.round(scene.brightness)}%`;
}

function sceneBrightnessFill(scene: HouseScene): string {
  if (scene.brightness === null) return "0%";
  return `${Math.min(100, Math.max(0, scene.brightness))}%`;
}

function sceneShareOverflow(scene: HouseScene): number {
  return Math.max(0, sceneShares(scene).length - 3);
}

function markThumbFailed(url: string): void {
  failedThumbs.value = { ...failedThumbs.value, [url]: true };
}

function roomOn(room: HouseRoom): boolean {
  return lightsIn(room).some((light) => light.on);
}

function toggleSelectedRoom(): void {
  const room = selectedRoom.value;
  if (room === null) return;
  void toggleRoomPower(room);
}

function lightSnapshots(room: HouseRoom): LightSnapshot[] {
  return lightsIn(room).map((light) => ({
    id: light.id,
    on: light.on,
    brightness: light.brightness,
    xy: light.xy,
    mirek: light.mirek,
    color: light.color,
  }));
}

function persistRoomRestores(): void {
  try {
    localStorage.setItem("better-hue-lights-room-restore", JSON.stringify(roomRestoreSnapshots.value));
  } catch {
    // The in-memory snapshot still restores the room during this session.
  }
}

function loadRoomRestores(): void {
  try {
    roomRestoreSnapshots.value = parseRoomRestoreMap(localStorage.getItem("better-hue-lights-room-restore"));
  } catch {
    roomRestoreSnapshots.value = {};
  }
}

function loadScenePins(): void {
  try {
    scenePins.value = parseScenePins(localStorage.getItem(PINS_KEY));
  } catch {
    scenePins.value = {};
  }
}

function loadPickerStyle(): void {
  try {
    pickerStyle.value = parsePickerStyle(localStorage.getItem(PICKER_STYLE_KEY));
  } catch {
    // Sliders are the default.
  }
}

watch(pickerStyle, (style) => {
  try {
    localStorage.setItem(PICKER_STYLE_KEY, style);
  } catch {
    // The style still applies until the page closes.
  }
});

async function togglePinned(room: HouseRoom, scene: HouseScene, event: MouseEvent): Promise<void> {
  const button = event.currentTarget;
  const focused = button === document.activeElement;
  scenePins.value = togglePin(scenePins.value, room.id, scene.id);
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(scenePins.value));
  } catch {
    // The pin still works until the page closes.
  }
  await nextTick();
  // The card moved in the page, which drops keyboard focus.
  if (focused && button instanceof HTMLElement) button.focus({ preventScroll: true });
}

function clearSceneFilter(): void {
  sceneQuery.value = "";
  pinnedOnly.value = false;
}

/** Esc empties the filter first. With nothing to empty it keeps its page-wide meaning. */
function onFilterEscape(event: KeyboardEvent): void {
  if (sceneQuery.value === "") return;
  event.preventDefault();
  event.stopPropagation();
  sceneQuery.value = "";
}

/** The list is already filtered, so Enter only puts a phone keyboard away. */
function onFilterEnter(event: KeyboardEvent): void {
  if (event.target instanceof HTMLElement) event.target.blur();
}

function pendingHas(key: string): boolean {
  return pending.value.includes(key) || live.value.includes(key);
}

function houseBusy(): boolean {
  return pendingHas("space") || pendingHas("house");
}

function roomBusy(room: HouseRoom): boolean {
  return houseBusy() || pendingHas(`room:${room.id}`) || lampsBusy(room.lightIds);
}

function lightBusy(light: HouseLight): boolean {
  return houseBusy() || lampsBusy([light.id]);
}

function lampsBusy(lightIds: readonly string[]): boolean {
  return [...pending.value, ...live.value].some((key) => writeReaches(key, lightIds, rooms.value));
}

/** Busy for any reason other than this light's own color drag. */
function lightPickerBusy(light: HouseLight): boolean {
  return lightBusy(light) && !ownDrag(`light:${light.id}`);
}

function roomPickerBusy(room: HouseRoom): boolean {
  return roomBusy(room) && !ownDrag(`room:${room.id}`);
}

/** A drag starts only when nothing else is writing to its lamps, and holds other writes off until it ends. */
function ownDrag(key: string): boolean {
  return live.value.includes(key);
}

function writeBlocked(key: string): boolean {
  if (pendingHas(key) || houseBusy()) return true;
  if (key === "space" || key === "house") return writing.value;
  if (key.startsWith("room:")) {
    const room = rooms.value.find((candidate) => candidate.id === key.slice(5));
    return room !== undefined && roomBusy(room);
  }
  if (key.startsWith("light:")) {
    const light = house.value?.lights.find((candidate) => candidate.id === key.slice(6));
    return light !== undefined && lightBusy(light);
  }
  return false;
}

function publishHouse(): void {
  if (confirmedHouse === null) {
    house.value = null;
    return;
  }
  let next = echoHold.apply(confirmedHouse);
  for (const key of pending.value) {
    const patch = pendingPatch.get(key);
    if (patch !== undefined) next = patch(next);
  }
  for (const key of live.value) next = liveColors.get(key)?.patch?.(next) ?? next;
  house.value = next;
}

function confirmHouse(next: House): void {
  const before = confirmedHouse;
  confirmedHouse = next;
  if (before !== null) sceneStates.value = followBridgeScenes(sceneStates.value, before, next);
  publishHouse();
}

/** Takes the answer to a request, unless the live stream has already shown something newer. */
function acceptHouse(next: House): void {
  if (!streaming) {
    runningEffect.value = next.activeAnimation ?? null;
    showPattern(next.activeSpatial ?? null);
  }
  if (streaming && confirmedHouse !== null && isOlder(next, confirmedHouse)) publishHouse();
  else confirmHouse(next);
}

function followBridge(): () => void {
  return followHouse({
    house: (next) => {
      streaming = true;
      void loadSpaces();
      failedThumbs.value = {};
      runningEffect.value = next.activeAnimation ?? null;
      showPattern(next.activeSpatial ?? null);
      confirmHouse(next);
    },
    patch: (patch) => {
      if (confirmedHouse !== null) confirmHouse(mergeHousePatch(confirmedHouse, patch));
    },
    animation: (active) => {
      runningEffect.value = active;
    },
    spatial: showPattern,
    closed: () => {
      streaming = false;
    },
  });
}

async function startEffect(room: HouseRoom, animation: string): Promise<void> {
  try {
    runningEffect.value = await startAnimation(room.id, animation);
  } catch (cause) {
    reportFailure("Could not start the effect", cause);
  }
}

/** True once the lamps are back to how they were before the effect. */
async function stopEffect(): Promise<boolean> {
  const effect = runningEffect.value;
  if (effect === null) return true;
  echoHold.clear();
  const stopped = await applyWrite(`room:${effect.roomId}`, null, stopAnimation);
  if (stopped) runningEffect.value = null;
  return stopped;
}

function showPattern(active: SpatialStatus | null): void {
  runningPattern.value = active === null ? null : { ...active, at: performance.now() };
}

async function startPattern(settings: SpatialSettings): Promise<void> {
  // New settings for the running pattern do not touch the other controls.
  const takesLamps = runningPattern.value?.stageId !== settings.stage;
  if (takesLamps && writeBlocked("house")) return;
  if (takesLamps) pending.value = [...pending.value, "house"];
  echoHold.clear();
  try {
    showPattern(await startSpatial(settings));
  } catch (cause) {
    reportFailure("Could not start the pattern", cause);
  } finally {
    if (takesLamps) pending.value = pending.value.filter((key) => key !== "house");
  }
}

/** True once the lamps are back to how they were before the pattern. */
async function stopPattern(): Promise<boolean> {
  echoHold.clear();
  const stopped = await applyWrite("house", null, stopSpatial);
  if (stopped) runningPattern.value = null;
  return stopped;
}

/** Ends a pattern or an effect on these lamps first, so that what is remembered about them is not one of its colors. */
async function settleLamps(room: HouseRoom): Promise<boolean> {
  const effect = runningEffect.value;
  if (effect !== null && writeReaches(`room:${effect.roomId}`, room.lightIds, rooms.value)) return stopEffect();
  const pattern = runningPattern.value;
  if (pattern === null || !pattern.lightIds.some((id) => room.lightIds.includes(id))) return true;
  return stopPattern();
}

async function toggleRoomPower(room: HouseRoom): Promise<void> {
  if (roomBusy(room)) return;
  if (roomOn(room)) {
    if (!(await settleLamps(room)) || !roomOn(room)) return;
    const snapshot = lightSnapshots(room);
    const turnedOff = await applyWrite(
      `room:${room.id}`,
      (current) => patchRoomPower(current, room.id, false),
      () => putRoom(room.id, { on: false }),
    );
    if (!turnedOff) return;
    roomRestoreSnapshots.value = rememberRoomOff(roomRestoreSnapshots.value, room.id, snapshot);
    persistRoomRestores();
    if (sceneState(room.id).previewSceneId !== null) {
      setSceneState(room.id, clearPreview(sceneState(room.id)));
    }
    return;
  }
  const saved = roomRestoreSnapshots.value[room.id];
  if (saved !== undefined && fitsRoom(saved, room.lightIds)) {
    const restored = await applyWrite(
      `room:${room.id}`,
      (current) => patchRoomRestore(current, saved),
      () => restoreRoom(room.id, saved),
    );
    if (!restored) return;
    roomRestoreSnapshots.value = takeRoomOn(roomRestoreSnapshots.value, room.id).next;
    persistRoomRestores();
    return;
  }
  await applyWrite(
    `room:${room.id}`,
    (current) => patchRoomPower(current, room.id, true),
    () => putRoom(room.id, { on: true }),
  );
}

/** False for a room of plugs, which has no brightness to show or set. */
function canDim(room: HouseRoom): boolean {
  return lightsIn(room).some((light) => light.dimmable);
}

function roomBrightness(room: HouseRoom): number {
  const lit = lightsIn(room).filter((light) => light.on && light.brightness !== null);
  if (lit.length === 0) return 0;
  return Math.round(lit.reduce((sum, light) => sum + (light.brightness ?? 0), 0) / lit.length);
}

function draftKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

function shownBrightness(kind: string, id: string, fallback: number): number {
  return drafts.value[draftKey(kind, id)] ?? fallback;
}

function syncToasterTheme(): void {
  toasterTheme.value = document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function reportFailure(title: string, cause: unknown): void {
  const detail = cause instanceof Error ? briefError(cause.message) : null;
  if (detail === null || detail === title) toast.error(title, { duration: 4000 });
  else toast.error(title, { description: detail, duration: 4000 });
}

async function load(): Promise<void> {
  loading.value = house.value === null;
  failedThumbs.value = {};
  try {
    acceptHouse(await fetchHouse());
  } catch (cause) {
    reportFailure("Could not read the house", cause);
  } finally {
    loading.value = false;
  }
}

async function loadSpaces(): Promise<void> {
  try {
    spaces.value = await fetchSpaces();
  } catch (cause) {
    reportFailure("Could not read the spaces", cause);
  }
}

function saveCurrentAsSpace(): void {
  spaceEdit.value = { space: null, title: "", rows: [] };
}

function editSpace(space: Space): void {
  spaceEdit.value = { space, title: space.title, rows: spaceRows(space.actions, rooms.value) };
}

const spaceDoesNothing = computed(() => {
  const edit = spaceEdit.value;
  return edit !== null && edit.space !== null && edit.rows.every((row) => row.power === "leave");
});

async function submitSpace(): Promise<void> {
  const edit = spaceEdit.value;
  if (edit === null || edit.title.trim() === "" || spaceDoesNothing.value) return;
  const { space, title, rows } = edit;
  await changeSpaces("Could not save the space", () =>
    space === null ? saveSpace({ title, current: true }) : saveSpace({ id: space.id, title, actions: spaceActions(rows, space.actions) }),
  );
}

async function removeSpace(space: Space): Promise<void> {
  if (!confirmingDelete.value) {
    confirmingDelete.value = true;
    return;
  }
  await changeSpaces("Could not delete the space", () => deleteSpace(space.id));
}

async function changeSpaces(failure: string, work: () => Promise<Space[]>): Promise<void> {
  if (spaceSaving.value) return;
  spaceSaving.value = true;
  try {
    spaces.value = await work();
    spaceEdit.value = null;
  } catch (cause) {
    reportFailure(failure, cause);
  } finally {
    spaceSaving.value = false;
  }
}

function rowSwatch(row: SpaceRow): string {
  return lampSwatch({ on: row.power === "on", color: true, xy: row.color.xy ?? null, mirek: row.color.mirek ?? null });
}

async function applyWrite(
  key: string,
  patch: ((current: House) => House) | null,
  work: () => Promise<{ warnings?: string[]; house: House }>,
): Promise<boolean> {
  if (house.value === null || writeBlocked(key)) return false;
  if (patch !== null) pendingPatch.set(key, patch);
  pending.value = [...pending.value, key];
  publishHouse();
  try {
    const result = await work();
    pendingPatch.delete(key);
    pending.value = pending.value.filter((candidate) => candidate !== key);
    if (patch !== null) echoHold.keep(key, patch);
    acceptHouse(result.house);
    const notice = warningNotice(result.warnings ?? []);
    if (notice !== null) toast.warning(notice, { duration: 4000 });
    return true;
  } catch (cause) {
    pendingPatch.delete(key);
    pending.value = pending.value.filter((candidate) => candidate !== key);
    publishHouse();
    reportFailure("Could not update the lights", cause);
    return false;
  }
}

async function chooseSpace(space: Space): Promise<void> {
  await applyWrite("space", (current) => patchSpace(current, space.actions), () => applySpace(space.id));
}

async function toggleLight(light: HouseLight): Promise<void> {
  const on = !light.on;
  await applyWrite(`light:${light.id}`, (current) => patchLight(current, light.id, { on }), () => putLight(light.id, { on }));
}

function moveColor(key: string, choice: ColorChoice): void {
  openLiveColor(key)?.writer.move(choice);
}

function commitColor(key: string, choice: ColorChoice): void {
  const session = openLiveColor(key);
  if (session === null) return;
  // Show it before the write starts, so an earlier preview's answer cannot move the slider back.
  showLiveColor(key, session, choice);
  session.writer.commit(choice);
}

function cancelColor(key: string): void {
  liveColors.get(key)?.writer.cancel();
}

function openLiveColor(key: string): LiveColor | null {
  const open = liveColors.get(key);
  if (open !== undefined) return open;
  const current = house.value;
  if (current === null || writeBlocked(key)) return null;
  const session: LiveColor = {
    turnOn: colorTargets(key, current).every((light) => !light.on),
    patch: null,
    writer: createLiveWriter<ColorChoice>({
      intervalMs: LIVE_WRITE_MS,
      now: () => performance.now(),
      setTimer: startTimer,
      send: (choice, final) => sendColor(key, session, choice, final),
      settled: () => {
        liveColors.delete(key);
        if (session.patch !== null) echoHold.keep(key, session.patch);
        live.value = live.value.filter((candidate) => candidate !== key);
        publishHouse();
      },
    }),
  };
  liveColors.set(key, session);
  live.value = [...live.value, key];
  return session;
}

function colorTargets(key: string, current: House): HouseLight[] {
  if (key.startsWith("light:")) return current.lights.filter((light) => light.id === key.slice(6));
  const room = current.rooms.find((candidate) => candidate.id === key.slice(5));
  return room === undefined ? [] : lightsIn(room);
}

/** Turns lamps on only when the whole target is dark, so a partly lit room keeps its dark lamps dark. */
function colorPatch(session: LiveColor, choice: ColorChoice) {
  return session.turnOn ? { ...choice, on: true } : { ...choice };
}

function showLiveColor(key: string, session: LiveColor, choice: ColorChoice): void {
  const patch = colorPatch(session, choice);
  session.patch = (current) =>
    key.startsWith("light:") ? patchLight(current, key.slice(6), patch) : patchRoomColor(current, key.slice(5), patch);
  publishHouse();
}

async function sendColor(key: string, session: LiveColor, choice: ColorChoice, final: boolean): Promise<void> {
  showLiveColor(key, session, choice);
  const shown = session.patch;
  const patch = colorPatch(session, choice);
  try {
    const result = key.startsWith("light:") ? await putLight(key.slice(6), patch) : await putRoom(key.slice(5), patch);
    acceptHouse(result.house);
    const notice = final ? warningNotice(result.warnings) : null;
    if (notice !== null) toast.warning(notice, { duration: 4000 });
  } catch (cause) {
    if (final) {
      if (session.patch === shown) session.patch = null;
      reportFailure("Could not update the lights", cause);
    }
    throw cause;
  }
}

/** The room's lit colors side by side, or grey when it is off. */
function roomSwatch(room: HouseRoom): string {
  const colors = [...new Set(shownLights(lightsIn(room)).map(lampSwatch))];
  return colors.length > 1 ? `conic-gradient(${colors.join(", ")})` : (colors[0] ?? "var(--muted)");
}

function setTheme(choice: ThemeChoice): void {
  theme.value = choice;
  applyTheme(choice);
  syncToasterTheme();
}

async function showPage(next: Page): Promise<void> {
  if (page.value === "rooms" && next !== "rooms") {
    const reverted = await revertCurrentPreview();
    if (!reverted) return;
  }
  page.value = next;
}

async function previewSceneCard(scene: HouseScene): Promise<void> {
  const room = selectedRoom.value;
  const current = house.value;
  if (room === null || current === null) return;
  await enqueueAudition(async () => {
    if (!(await settleLamps(room))) return;
    const state = sceneState(room.id);
    if (state.previewSceneId === scene.id) return;
    const committed = state.activeSceneId ?? committedSceneId(room, current);
    const base = state.previewSceneId === null ? { ...state, activeSceneId: committed } : state;
    const wasDynamic = roomScenes.value.some((candidate) => candidate.id === committed && candidate.dynamic);
    const snapshot = base.snapshot ?? snapshotRoom(room.id, committed, wasDynamic, lightsIn(room));
    setSceneState(room.id, beginPreview(base, scene.id, snapshot));
    const key = `room:${room.id}`;
    if (writeBlocked(key)) {
      setSceneState(room.id, clearPreview(sceneState(room.id)));
      return;
    }
    pending.value = [...pending.value, key];
    echoHold.clear();
    try {
      const result = await recallScene(scene.id);
      pending.value = pending.value.filter((candidate) => candidate !== key);
      acceptHouse(result.house);
      const notice = warningNotice(result.warnings ?? []);
      if (notice !== null) toast.warning(notice, { duration: 4000 });
    } catch (cause) {
      pending.value = pending.value.filter((candidate) => candidate !== key);
      reportFailure("Could not preview that scene", cause);
      const stored = sceneState(room.id).snapshot;
      if (stored !== null) {
        try {
          const restored = await returnTo(stored);
          acceptHouse(restored.house);
        } catch (restoreCause) {
          reportFailure("Could not restore the room", restoreCause);
        }
      }
      setSceneState(room.id, clearPreview(sceneState(room.id)));
    }
  });
}

function returnTo(snapshot: RoomSnapshot): Promise<WriteResult> {
  if (snapshot.dynamic && snapshot.activeSceneId !== null) return recallScene(snapshot.activeSceneId, true);
  return restoreRoom(snapshot.roomId, snapshot.lights);
}

/** Starts the bridge moving the scene's colors, or recalls the scene again to hold them still. */
async function toggleDynamic(room: HouseRoom, scene: HouseScene): Promise<void> {
  if (writeBlocked(`room:${room.id}`)) return;
  echoHold.clear();
  await applyWrite(`room:${room.id}`, null, () => recallScene(scene.id, !scene.dynamic));
}

async function revertRoomPreview(roomId: string): Promise<boolean> {
  const state = sceneState(roomId);
  if (state.previewSceneId === null) return true;
  const key = `room:${roomId}`;
  if (writeBlocked(key)) return false;
  pending.value = [...pending.value, key];
  echoHold.clear();
  try {
    if (state.snapshot !== null) {
      const result = await returnTo(state.snapshot);
      pending.value = pending.value.filter((candidate) => candidate !== key);
      acceptHouse(result.house);
      const notice = warningNotice(result.warnings ?? []);
      if (notice !== null) toast.warning(notice, { duration: 4000 });
    } else {
      pending.value = pending.value.filter((candidate) => candidate !== key);
    }
    setSceneState(roomId, clearPreview(state));
    return true;
  } catch (cause) {
    pending.value = pending.value.filter((candidate) => candidate !== key);
    reportFailure("Could not restore the room", cause);
    return false;
  }
}

async function revertCurrentPreview(): Promise<boolean> {
  const roomId = selectedRoomId.value ?? selectedRoom.value?.id ?? null;
  if (roomId === null) return true;
  return revertRoomPreview(roomId);
}

async function cancelPreview(): Promise<void> {
  await revertCurrentPreview();
}

function applyPreview(): void {
  const room = selectedRoom.value;
  if (room === null) return;
  const state = sceneState(room.id);
  if (state.previewSceneId === null) return;
  setSceneState(room.id, commitPreview(state));
}

function rangeNumber(event: Event): number | null {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return null;
  const value = Number(target.value);
  return Number.isFinite(value) ? value : null;
}

function onSlider(kind: string, id: string, event: Event): void {
  const next = rangeNumber(event);
  if (next === null) return;
  stopDraftRelease?.();
  drafts.value = { ...drafts.value, [draftKey(kind, id)]: next };
}

function dropDraft(key: string): void {
  const { [key]: _dropped, ...rest } = drafts.value;
  drafts.value = rest;
}

/** A drag that ends where it began sends no change event, and its draft would hide live updates from then on. */
function onPointerEnd(): void {
  stopDraftRelease?.();
  stopDraftRelease = startTimer(() => {
    for (const key of Object.keys(drafts.value)) if (!pendingHas(key)) dropDraft(key);
  }, DRAFT_RELEASE_MS);
}

async function commitRoomBrightness(room: HouseRoom, event: Event): Promise<void> {
  const brightness = rangeNumber(event);
  if (brightness === null) return;
  await applyWrite(
    `room:${room.id}`,
    (current) => patchRoomBrightness(current, room.id, brightness),
    () => putRoom(room.id, { brightness }),
  );
  dropDraft(draftKey("room", room.id));
}

async function commitLightBrightness(light: HouseLight, event: Event): Promise<void> {
  const brightness = rangeNumber(event);
  if (brightness === null) return;
  await applyWrite(
    `light:${light.id}`,
    (current) => patchLight(current, light.id, { brightness }),
    () => putLight(light.id, { brightness }),
  );
  dropDraft(draftKey("light", light.id));
}

async function submitCommand(): Promise<void> {
  const text = commandText.value.trim();
  if (text.length === 0) return;
  if (writeBlocked("house")) return;
  pending.value = [...pending.value, "house"];
  echoHold.clear();
  try {
    const result = await runCommand(text);
    pending.value = pending.value.filter((candidate) => candidate !== "house");
    acceptHouse(result.house);
    commandText.value = "";
    paletteOpen.value = false;
  } catch (cause) {
    pending.value = pending.value.filter((candidate) => candidate !== "house");
    reportFailure("Could not run that command", cause);
  }
}

function savedRoomId(): string | null {
  const prefix = "#room=";
  if (location.hash.startsWith(prefix)) {
    const id = decodeURIComponent(location.hash.slice(prefix.length));
    if (id.length > 0) return id;
  }
  try {
    return localStorage.getItem("better-hue-lights-room");
  } catch {
    return null;
  }
}

async function selectRoom(id: string): Promise<void> {
  const index = rooms.value.findIndex((room) => room.id === id);
  if (index < 0) return;
  if (selectedRoomId.value !== null && selectedRoomId.value !== id) {
    const reverted = await revertCurrentPreview();
    if (!reverted) return;
  }
  if (selectedRoomId.value !== id) clearSceneFilter();
  roomTab.value = roomTabAfterSelect(selectedRoomId.value, id, roomTab.value);
  selectedRoomId.value = id;
  roomIndex.value = index;
  try {
    localStorage.setItem("better-hue-lights-room", id);
  } catch {
    // The room still switches when storage is unavailable.
  }
  const hash = `#room=${encodeURIComponent(id)}`;
  if (location.hash !== hash) history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
}

function reconcileRoom(): void {
  const list = rooms.value;
  if (list.length === 0) return;
  const saved = selectedRoomId.value ?? savedRoomId();
  const match = list.find((room) => room.id === saved) ?? list[0];
  if (match !== undefined) void selectRoom(match.id);
}

async function focusRoom(index: number): Promise<void> {
  const count = rooms.value.length;
  if (count === 0) return;
  const room = rooms.value[(index + count) % count];
  if (room === undefined) return;
  await selectRoom(room.id);
  const button = document.querySelector<HTMLElement>(`[data-room-id="${room.id}"]`);
  button?.focus();
  button?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function onHashChange(): void {
  const id = savedRoomId();
  if (id === null || !rooms.value.some((room) => room.id === id)) return;
  void showPage("rooms").then(() => selectRoom(id));
}

function onKey(event: KeyboardEvent): void {
  // The dialog closes on Esc by itself.
  if (spaceEdit.value !== null) return;
  const target = event.target;
  const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
  const activating = target instanceof HTMLElement && (target.tagName === "BUTTON" || target.tagName === "A");
  const room = selectedRoom.value;
  const previewing = page.value === "rooms" && room !== null && sceneState(room.id).previewSceneId !== null;
  if (previewing && event.key === "Escape") {
    event.preventDefault();
    void cancelPreview();
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    paletteOpen.value = !paletteOpen.value;
    return;
  }
  if (typing || paletteOpen.value) return;
  if (previewing && event.key === "Enter" && !activating) {
    event.preventDefault();
    applyPreview();
    return;
  }
  if (event.key === "1") {
    event.preventDefault();
    void showPage("spaces");
    return;
  }
  if (event.key === "2") {
    event.preventDefault();
    void showPage("rooms");
    return;
  }
  if (event.key === "3") {
    event.preventDefault();
    void showPage("settings");
    return;
  }
  if (event.key === "4") {
    event.preventDefault();
    void showPage("floorplan");
    return;
  }
  if (page.value !== "rooms") return;
  if (event.key === "j" || event.key === "ArrowDown") {
    event.preventDefault();
    void focusRoom(roomIndex.value + 1);
  }
  if (event.key === "k" || event.key === "ArrowUp") {
    event.preventDefault();
    void focusRoom(roomIndex.value - 1);
  }
}

watch(house, (current, previous) => {
  if (current !== null) syncCommittedScenes(current);
  if (current?.rooms !== previous?.rooms) reconcileRoom();
});

// On a phone the switcher rows scroll sideways, and the selected room can be past the edge.
watch([page, selectedRoomId, loading], async () => {
  await nextTick();
  document.querySelector(".room-switch.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
});

watch(spaceEdit, async (edit) => {
  confirmingDelete.value = false;
  await nextTick();
  const dialog = spaceDialog.value;
  if (dialog === null) return;
  if (edit !== null && !dialog.open) dialog.showModal();
  if (edit === null && dialog.open) dialog.close();
});

watch(paletteOpen, async (open) => {
  await nextTick();
  const dialog = commandDialog.value;
  if (dialog === null) return;
  if (open && !dialog.open) dialog.showModal();
  if (!open && dialog.open) dialog.close();
});

onMounted(() => {
  theme.value = readTheme();
  applyTheme(theme.value);
  loadRoomRestores();
  loadScenePins();
  loadPickerStyle();
  syncToasterTheme();
  stopThemeWatch = watchSystemTheme(() => {
    queueMicrotask(syncToasterTheme);
    return theme.value;
  });
  window.addEventListener("keydown", onKey);
  window.addEventListener("hashchange", onHashChange);
  if (location.hash.startsWith("#room=")) page.value = "rooms";
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
  void load();
  void loadSpaces();
  stopFollowing = followBridge();
});

onUnmounted(() => {
  stopThemeWatch?.();
  stopFollowing?.();
  stopDraftRelease?.();
  echoHold.clear();
  window.removeEventListener("pointerup", onPointerEnd);
  window.removeEventListener("pointercancel", onPointerEnd);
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
      <button type="button" class="ghost" :aria-label="`Stop ${effectElsewhere.animation} in ${effectElsewhere.room}`" @click="stopEffect">Stop</button>
    </div>

    <div v-if="runningPattern !== null && page !== 'floorplan'" class="effect-pill">
      <span role="status"><strong>{{ SHADER_NAMES[runningPattern.shader].name }}</strong> in {{ runningPattern.stage }}</span>
      <button type="button" class="ghost" :disabled="writing" :aria-label="`Stop ${SHADER_NAMES[runningPattern.shader].name} in ${runningPattern.stage}`" @click="stopPattern">Stop</button>
    </div>

    <p v-if="loading" class="muted">Reading the bridge</p>

    <section v-else-if="page === 'spaces'" class="space-grid" aria-label="Spaces">
      <div v-for="space in spaces" :key="space.id" class="space-cell">
        <button type="button" class="space-card" :class="{ 'is-active': activeSpaces.includes(space.id) }" :disabled="writing" @click="chooseSpace(space)">
          <strong>{{ space.title }}</strong>
          <span>{{ space.detail }}</span>
          <span v-if="activeSpaces.includes(space.id)" class="status">Active</span>
        </button>
        <button v-if="!FIXED_SPACES.includes(space.id)" type="button" class="space-edit" :aria-label="`Edit ${space.title}`" @click="editSpace(space)">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 20h4L19 9l-4-4L4 16z" />
            <path d="M13 7l4 4" />
          </svg>
        </button>
      </div>
      <button type="button" class="space-add" @click="saveCurrentAsSpace">+ Save current</button>
    </section>

    <section v-else-if="page === 'rooms'" class="rooms-layout" aria-label="Rooms">
      <nav class="room-switcher" aria-label="Room switcher">
        <div v-for="group in switcherGroups" :key="group.title" class="room-group" role="group" :aria-label="group.title">
          <span v-if="group.title === 'Zones'" class="room-group-title" aria-hidden="true">Zones</span>
          <div
            v-for="room in group.rooms"
            :key="room.id"
            class="room-switch"
            :class="{ 'is-active': selectedRoom?.id === room.id }"
          >
            <button
              type="button"
              class="room-switch-main"
              :aria-pressed="selectedRoom?.id === room.id"
              :data-room-id="room.id"
              @click="selectRoom(room.id)"
            >
              <span class="room-dot" :class="{ 'is-on': roomOn(room) }" />
              <span class="room-switch-name">{{ room.name }}</span>
              <span v-if="roomOn(room) && canDim(room)" class="nums room-switch-level">{{ roomBrightness(room) }}%</span>
            </button>
            <button
              type="button"
              class="switch"
              role="switch"
              :aria-checked="roomOn(room)"
              :aria-label="`${room.name} power`"
              :disabled="roomBusy(room)"
              @click.stop="toggleRoomPower(room)"
            />
          </div>
        </div>
      </nav>

      <article v-if="selectedRoom" class="room">
        <header class="room-header">
          <div class="row">
            <div class="room-title">
              <h2>{{ selectedRoom.name }}</h2>
              <span v-if="selectedRoom.kind === 'zone'" class="zone-tag">Zone</span>
            </div>
            <div class="row-actions">
              <button
                v-if="selectedRoomColor !== null"
                type="button"
                class="ghost color-toggle"
                :aria-expanded="roomColorOpen"
                aria-controls="room-color"
                :aria-label="`Temp / Color for ${selectedRoom.name}`"
                @click="roomColorOpen = !roomColorOpen"
              >
                <span class="lamp-swatch" :style="{ background: roomSwatch(selectedRoom) }" aria-hidden="true" />
                Temp / Color
              </button>
              <button
                type="button"
                class="switch"
                role="switch"
                :aria-checked="roomOn(selectedRoom)"
                :aria-label="`${selectedRoom.name} power`"
                :disabled="roomBusy(selectedRoom)"
                @click="toggleSelectedRoom"
              />
            </div>
          </div>
          <label v-if="canDim(selectedRoom)" class="meter">
            <span class="meter-label">
              <span>Brightness</span>
              <span class="nums">{{ shownBrightness("room", selectedRoom.id, roomBrightness(selectedRoom)) }}%</span>
            </span>
            <input
              class="range"
              type="range"
              min="1"
              max="100"
              step="1"
              :value="shownBrightness('room', selectedRoom.id, roomBrightness(selectedRoom))"
              :style="{ '--fill': `${shownBrightness('room', selectedRoom.id, roomBrightness(selectedRoom))}%` }"
              :aria-label="`${selectedRoom.name} brightness`"
              :disabled="roomBusy(selectedRoom)"
              @input="onSlider('room', selectedRoom.id, $event)"
              @change="commitRoomBrightness(selectedRoom, $event)"
            />
          </label>
          <div v-if="roomColorOpen && selectedRoomColor !== null" id="room-color">
            <ColorPicker
              :key="selectedRoom.id"
              v-model:picker-style="pickerStyle"
              :target-id="`room:${selectedRoom.id}`"
              :label="selectedRoom.name"
              v-bind="selectedRoomColor"
              :disabled="roomPickerBusy(selectedRoom)"
              @move="moveColor"
              @commit="commitColor"
              @cancel="cancelColor"
            />
          </div>
        </header>

        <div class="segment room-tabs" role="tablist" :aria-label="`${selectedRoom.name} sections`">
          <button type="button" role="tab" :aria-selected="roomTab === 'scenes'" :aria-pressed="roomTab === 'scenes'" @click="roomTab = 'scenes'">
            Scenes ({{ roomScenes.length }})
          </button>
          <button type="button" role="tab" :aria-selected="roomTab === 'lights'" :aria-pressed="roomTab === 'lights'" @click="roomTab = 'lights'">
            Lights ({{ lightsIn(selectedRoom).length }})
          </button>
        </div>

        <section v-if="roomTab === 'scenes'" class="scene-preview" :aria-label="`${selectedRoom.name} scenes`">
          <h3 class="scene-heading">SCENES (3D PREVIEW)</h3>
          <p v-if="roomScenes.length === 0" class="muted">No scenes. Add some to this {{ selectedRoom.kind }} in the Hue app.</p>
          <div v-if="canFilterScenes" class="scene-filter" role="search">
            <input
              v-model="sceneQuery"
              type="search"
              :placeholder="`Filter ${roomScenes.length} scenes`"
              :aria-label="`Filter ${selectedRoom.name} scenes by name`"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              enterkeyhint="done"
              @keydown.esc="onFilterEscape"
              @keydown.enter="onFilterEnter"
            />
            <button type="button" class="ghost" :aria-pressed="pinnedOnly" aria-label="Pinned only" @click="pinnedOnly = !pinnedOnly">
              Pinned <span class="nums">{{ roomPinCount }}</span>
            </button>
          </div>
          <div v-if="shownScenes.length > 0" class="scene-grid">
            <div v-for="scene in shownScenes" :key="scene.id" class="scene-cell">
              <button
                type="button"
                class="scene-card"
                :class="{
                  'is-active': isSceneActive(selectedRoom, scene) && !isScenePreview(selectedRoom, scene),
                  'is-preview': isScenePreview(selectedRoom, scene),
                }"
                :aria-pressed="isScenePreview(selectedRoom, scene) || isSceneActive(selectedRoom, scene)"
                :disabled="roomBusy(selectedRoom)"
                @click="previewSceneCard(scene)"
              >
                <span class="scene-thumb">
                  <img
                    v-if="scene.thumbUrl && failedThumbs[scene.thumbUrl] !== true"
                    :src="scene.thumbUrl"
                    loading="lazy"
                    decoding="async"
                    :alt="`${scene.name} studio preview`"
                    @error="markThumbFailed(scene.thumbUrl)"
                  />
                  <span v-else class="scene-fallback" :style="{ background: sceneSwatch(scene.colors) }" />
                  <span v-if="isScenePreview(selectedRoom, scene)" class="scene-previewing">Previewing</span>
                  <span
                    v-else-if="isSceneActive(selectedRoom, scene)"
                    class="scene-active"
                    :class="{ 'is-muted': previewScene !== null }"
                  >
                    <span class="scene-active-dot" aria-hidden="true" />
                    Active
                  </span>
                </span>
                <span class="scene-alloc" aria-hidden="true">
                  <span
                    v-for="(entry, index) in sceneShares(scene)"
                    :key="`${scene.id}-seg-${index}`"
                    class="scene-alloc-seg"
                    :style="{ flexGrow: entry.percent, background: entry.css }"
                    :title="shareTitle(entry)"
                  />
                </span>
                <span class="scene-footer">
                  <strong>{{ scene.name }}</strong>
                  <span class="scene-chips">
                    <span v-for="(entry, index) in sceneShares(scene).slice(0, 3)" :key="`${scene.id}-chip-${index}`" class="scene-chip" :title="shareTitle(entry)">
                      <span class="scene-chip-dot" :style="{ background: entry.css }" />
                      <span class="nums">{{ entry.percent }}%</span>
                    </span>
                    <span v-if="sceneShareOverflow(scene) > 0" class="scene-more">+{{ sceneShareOverflow(scene) }}</span>
                  </span>
                  <span class="scene-brightness">
                    <svg class="scene-brightness-icon" viewBox="0 0 24 24" title="Overall scene brightness" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M9 18h6" />
                      <path d="M10 21h4" />
                      <path d="M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V17h5v-1.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3z" />
                    </svg>
                    <span class="scene-brightness-track" aria-hidden="true">
                      <span class="scene-brightness-fill" :style="{ width: sceneBrightnessFill(scene) }" />
                    </span>
                    <span class="nums scene-brightness-value">{{ sceneBrightnessLabel(scene) }}</span>
                  </span>
                </span>
              </button>
              <div class="scene-thumb-bar">
                <span v-if="scene.dynamic" class="scene-dynamic">Dynamic</span>
                <button
                  v-if="scene.hasPalette && previewScene === null && isSceneActive(selectedRoom, scene)"
                  type="button"
                  class="scene-play"
                  :disabled="roomBusy(selectedRoom)"
                  :aria-label="scene.dynamic ? `Stop ${scene.name} dynamic colors` : `Play ${scene.name} dynamic colors`"
                  @click.stop="toggleDynamic(selectedRoom, scene)"
                >
                  {{ scene.dynamic ? "Stop" : "Play Dynamic" }}
                </button>
              </div>
              <button
                type="button"
                class="scene-pin"
                :aria-pressed="roomPins.includes(scene.id)"
                :aria-label="`Pin ${scene.name}`"
                @click.stop="togglePinned(selectedRoom, scene, $event)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                  <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />
                </svg>
              </button>
            </div>
          </div>
          <div v-else-if="canFilterScenes" class="scene-none">
            <p v-if="pinnedOnly && roomPinCount === 0">No pinned scenes in {{ selectedRoom.name }} yet. Tap the star on a scene to pin it.</p>
            <p v-else>No {{ pinnedOnly ? "pinned " : "" }}scene matches “{{ sceneQuery.trim() }}”.</p>
            <button type="button" class="ghost" @click="clearSceneFilter">Show all</button>
          </div>
        </section>

        <div v-if="roomTab === 'scenes'" class="effects" :aria-label="`${selectedRoom.name} effects`">
          <span class="effects-label">Effects</span>
          <button
            v-for="animation in animations"
            :key="animation"
            type="button"
            class="ghost"
            :aria-pressed="runningEffect?.roomId === selectedRoom.id && runningEffect.animation === animation"
            @click="startEffect(selectedRoom, animation)"
          >
            {{ animation }}
          </button>
          <button
            type="button"
            class="ghost"
            :disabled="runningEffect === null"
            @click="stopEffect"
          >
            Stop
          </button>
        </div>

        <div v-if="roomTab === 'lights'" class="light-grid">
          <article v-for="light in lightsIn(selectedRoom)" :key="light.id" class="light-card">
            <div class="row">
              <div class="light-title">
                <span
                  class="lamp-swatch"
                  :class="{ 'is-on': light.on }"
                  :style="{ background: lampSwatch(light), '--lamp-glow': lampSwatch(light) }"
                  :title="lampModeLabel(light)"
                />
                <h3>{{ light.name }}<template v-if="light.reachable === false">, not answering</template></h3>
                <span v-if="selectedRoom.kind === 'zone' && light.roomName !== null" class="lamp-room">{{ light.roomName }}</span>
                <span v-if="lampModeLabel(light)" class="lamp-mode">{{ lampModeLabel(light) }}</span>
              </div>
              <button
                type="button"
                class="switch"
                role="switch"
                :aria-checked="light.on"
                :aria-label="`${light.name} power`"
                :disabled="lightBusy(light)"
                @click="toggleLight(light)"
              />
            </div>
            <label v-if="light.dimmable" class="meter">
              <span class="meter-label">
                <span>Brightness</span>
                <span class="nums">{{ shownBrightness("light", light.id, Math.round(light.brightness ?? 0)) }}%</span>
              </span>
              <input
                class="range"
                type="range"
                min="1"
                max="100"
                step="1"
                :disabled="!light.on || lightBusy(light)"
                :value="shownBrightness('light', light.id, Math.round(light.brightness ?? 0))"
                :style="{
                  '--fill': `${shownBrightness('light', light.id, Math.round(light.brightness ?? 0))}%`,
                  '--fill-color': lampSliderColor(light),
                }"
                :aria-label="`${light.name} brightness`"
                @input="onSlider('light', light.id, $event)"
                @change="commitLightBrightness(light, $event)"
              />
            </label>
            <ColorPicker
              v-if="light.capabilities !== 'switch' && light.capabilities !== 'dimmable'"
              v-model:picker-style="pickerStyle"
              :target-id="`light:${light.id}`"
              :label="light.name"
              :color="light.color"
              :xy="light.xy"
              :mirek="light.mirek"
              :mirek-min="light.mirekMin"
              :mirek-max="light.mirekMax"
              :gamut="light.gamut"
              :disabled="lightPickerBusy(light)"
              @move="moveColor"
              @commit="commitColor"
              @cancel="cancelColor"
            />
          </article>
        </div>

        <div v-if="previewScene" class="scene-confirm" role="status">
          <p class="scene-confirm-label">
            <span class="scene-confirm-dot" :style="{ background: previewSwatch(previewScene) }" />
            Previewing "{{ previewScene.name }}"
          </p>
          <div class="scene-confirm-actions">
            <button
              v-if="previewScene.hasPalette && selectedRoom !== null"
              type="button"
              class="ghost scene-confirm-play"
              :disabled="roomBusy(selectedRoom)"
              @click="toggleDynamic(selectedRoom, previewScene)"
            >
              {{ previewScene.dynamic ? "Stop Dynamic" : "Play Dynamic" }}
            </button>
            <button type="button" class="ghost" :disabled="selectedRoom !== null && roomBusy(selectedRoom)" @click="cancelPreview">Cancel</button>
            <button type="button" class="scene-apply" :disabled="selectedRoom !== null && roomBusy(selectedRoom)" @click="applyPreview">Apply</button>
          </div>
        </div>
      </article>
    </section>

    <FloorplanStage v-else-if="page === 'floorplan'" :running="runningPattern" :disabled="writing" @start="startPattern" @stop="stopPattern" @failed="reportFailure" />

    <section v-else class="stack" aria-label="Settings">
      <div class="callout" :class="{ calm: !problem }">
        <h2 v-if="problem"><span class="nums">{{ silentLights.length }}</span> {{ silentLights.length === 1 ? "light is" : "lights are" }} not answering Zigbee</h2>
        <h2 v-else>Every light is answering</h2>
        <p v-if="problem" class="muted">The bridge keeps the last requested state. A silent bulb may not change until it reconnects.</p>
        <p v-else class="muted">No Zigbee problems are reported right now.</p>
        <ul v-if="problem" class="silent-grid">
          <li v-for="light in silentLights" :key="light.id">
            <span class="dot" />
            {{ light.name }}
          </li>
        </ul>
      </div>

      <div class="settings-card">
        <div class="segment segment-fit" role="group" aria-label="Theme">
          <button type="button" :aria-pressed="theme === 'light'" @click="setTheme('light')">Light</button>
          <button type="button" :aria-pressed="theme === 'dark'" @click="setTheme('dark')">Dark</button>
          <button type="button" :aria-pressed="theme === 'system'" @click="setTheme('system')">System</button>
        </div>
        <div class="actions">
          <button type="button" class="secondary" :disabled="writing" @click="load">Refresh</button>
          <button type="button" class="secondary" @click="paletteOpen = true">Command</button>
        </div>
      </div>
    </section>

    <dialog ref="commandDialog" class="command" aria-labelledby="command-title" @close="paletteOpen = false" @click.self="paletteOpen = false">
      <div class="command-body">
        <header class="command-header">
          <h2 id="command-title">Lighting command</h2>
          <button type="button" class="icon-button command-close" aria-label="Close" @click="paletteOpen = false">×</button>
        </header>
        <p class="muted">Type the same sentence you would say, such as “turn the kitchen off”.</p>
        <form @submit.prevent="submitCommand">
          <input v-model="commandText" type="text" autofocus aria-label="Lighting command" placeholder="set the living room to 40 percent" />
          <button type="submit" class="secondary" :disabled="writing">Run</button>
        </form>
      </div>
    </dialog>
    <dialog ref="spaceDialog" class="command" aria-labelledby="space-title" @close="spaceEdit = null" @click.self="spaceEdit = null">
      <div v-if="spaceEdit !== null" class="command-body">
        <header class="command-header">
          <h2 id="space-title">{{ spaceEdit.space === null ? "Save current" : `Edit ${spaceEdit.space.title}` }}</h2>
          <button type="button" class="icon-button command-close" aria-label="Close" @click="spaceEdit = null">×</button>
        </header>
        <p v-if="spaceEdit.space === null" class="muted">Saves each room's power, brightness, and color as they are now. A room with several colors is saved as one.</p>
        <form @submit.prevent="submitSpace">
          <label class="space-name">
            Name
            <input v-model="spaceEdit.title" type="text" maxlength="40" required :autofocus="spaceEdit.space === null" placeholder="Movie night" />
          </label>
          <ul v-if="spaceEdit.space !== null" class="space-rows">
            <li v-for="row in spaceEdit.rows" :key="row.roomId">
              <span class="lamp-swatch" :style="{ background: rowSwatch(row) }" />
              <span class="space-row-name">{{ row.name }}</span>
              <select v-model="row.power" :aria-label="row.name">
                <option value="on">On</option>
                <option value="off">Off</option>
                <option value="leave">Leave as is</option>
              </select>
              <div v-if="row.power === 'on'" class="space-level">
                <input
                  v-model.number="row.brightness"
                  class="range"
                  type="range"
                  min="1"
                  max="100"
                  step="1"
                  :style="{ '--fill': `${row.brightness}%` }"
                  :aria-label="`${row.name} brightness`"
                />
                <span class="nums">{{ row.brightness }}%</span>
              </div>
            </li>
          </ul>
          <p v-if="spaceDoesNothing" class="muted">Set at least one room to On or Off.</p>
          <div class="space-dialog-actions">
            <button
              v-if="spaceEdit.space !== null && !PRESET_SPACES.includes(spaceEdit.space.id)"
              type="button"
              class="ghost space-delete"
              :disabled="spaceSaving"
              @click="removeSpace(spaceEdit.space)"
            >
              {{ confirmingDelete ? "Tap again to delete" : "Delete" }}
            </button>
            <button type="submit" class="scene-apply" :disabled="spaceSaving || spaceDoesNothing || spaceEdit.title.trim() === ''">Save</button>
          </div>
        </form>
      </div>
    </dialog>
    <Toaster :theme="toasterTheme" :mobile-offset="{ bottom: 'calc(16px + env(safe-area-inset-bottom))' }" />
  </div>
</template>
