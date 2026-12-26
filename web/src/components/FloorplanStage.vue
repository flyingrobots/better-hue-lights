<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { evaluateShader, MAX_SPEED, MIN_SPEED, SPATIAL_SHADERS, timeAt, type Point, type ShaderClock, type SpatialShader } from "../../../src/spatial-shaders";
import { fetchStages, resetPositions, savePositions, type RunningPattern, type SpatialSettings, type Stage, type StagePoint } from "@/lib/api";
import { dotStyle, MIN_INTENSITY, nudged, parsePatternChoice, pointAt, rgbBytes, secondsPerLamp, SHADER_NAMES } from "@/lib/floorplan";

const props = defineProps<{
  /** The pattern on the lamps now, which any page may have started. */
  running: RunningPattern | null;
  /** The lamps are busy with another change. */
  disabled: boolean;
}>();

const emit = defineEmits<{
  start: [settings: SpatialSettings];
  stop: [];
  failed: [title: string, cause: unknown];
}>();

const CHOICE_KEY = "better-hue-lights-pattern";
/** The field is drawn this small and stretched, which also blurs it. */
const FIELD = { width: 48, height: 30 };
const FRAME_MS = 33;
/** More names than this would lie on top of each other. */
const MOST_NAMES = 8;
const PREVIEW_SEED = 1;
const STAGE_GROUPS = [
  { kind: "area", title: "Entertainment areas" },
  { kind: "room", title: "Rooms" },
  { kind: "zone", title: "Zones" },
] as const;

const stages = ref<Stage[]>([]);
const loading = ref(true);
const choice = ref(readChoice());
/** Dots that are being moved, or whose new place is still being saved. */
const moves = ref<Record<string, Point>>({});
const dragging = ref<string | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const room = ref<HTMLElement | null>(null);
let previewClock: ShaderClock = { time: 0, at: performance.now(), speed: choice.value.speed };
let frame = 0;
let drawnAt = 0;
const stillPicture = window.matchMedia("(prefers-reduced-motion: reduce)");

const stage = computed(() => stages.value.find((candidate) => candidate.id === choice.value.stageId) ?? stages.value[0] ?? null);
const groups = computed(() => STAGE_GROUPS.map((group) => ({ ...group, stages: stages.value.filter(({ kind }) => kind === group.kind) })).filter((group) => group.stages.length > 0));
const points = computed(() => (stage.value?.points ?? []).map((point): StagePoint => ({ ...point, ...moves.value[point.id] })));
const runsHere = computed(() => props.running !== null && props.running.stageId === stage.value?.id);
const answering = computed(() => points.value.filter((point) => point.reachable !== false).length);
const silent = computed(() => points.value.length - answering.value);

function readChoice() {
  try {
    return parsePatternChoice(localStorage.getItem(CHOICE_KEY));
  } catch {
    return parsePatternChoice(null);
  }
}

watch(choice, (next) => {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(next));
  } catch {
    // The choice still holds until the page closes.
  }
});

/** Shows what is on the lamps, also when another page changed it. */
watch(() => props.running, (running, before) => {
  if (running === null) return;
  const opened = before === undefined || before === null;
  if (!opened && running.stageId !== stage.value?.id) return;
  choice.value = { stageId: running.stageId, shader: running.shader, speed: running.speed, intensity: Math.max(MIN_INTENSITY, running.intensity) };
}, { immediate: true });

async function load(): Promise<void> {
  try {
    stages.value = await fetchStages();
  } catch (cause) {
    emit("failed", "Could not read the floorplan", cause);
  } finally {
    loading.value = false;
  }
}

function pickStage(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return;
  moves.value = {};
  choice.value = { ...choice.value, stageId: event.target.value };
}

function pickShader(shader: SpatialShader): void {
  choice.value = { ...choice.value, shader };
  retune();
}

function slide(field: "speed" | "intensity", event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  const value = Number(event.target.value) / 100;
  if (field === "speed") {
    const now = performance.now();
    previewClock = { time: timeAt(previewClock, now), at: now, speed: value };
  }
  choice.value = { ...choice.value, [field]: value };
}

/** A running pattern takes new settings right away. */
function retune(): void {
  if (runsHere.value) start();
}

function start(): void {
  if (stage.value === null) return;
  const { shader, speed, intensity } = choice.value;
  emit("start", { stage: stage.value.id, shader, speed, intensity });
}

function grab(point: StagePoint, event: PointerEvent): void {
  if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  dragging.value = point.id;
}

function drag(point: StagePoint, event: PointerEvent): void {
  if (dragging.value !== point.id || room.value === null) return;
  moves.value = { ...moves.value, [point.id]: pointAt(event.clientX, event.clientY, room.value.getBoundingClientRect()) };
}

function drop(point: StagePoint): void {
  if (dragging.value !== point.id) return;
  dragging.value = null;
  void saveMove(point);
}

function abandon(point: StagePoint): void {
  if (dragging.value === point.id) dragging.value = null;
  forgetMove(point.id);
}

function onDotKey(point: StagePoint, event: KeyboardEvent): void {
  const next = nudged(point, event.key);
  if (next === null) return;
  // The page would scroll.
  event.preventDefault();
  event.stopPropagation();
  moves.value = { ...moves.value, [point.id]: next };
}

function forgetMove(id: string): void {
  const { [id]: _dropped, ...rest } = moves.value;
  moves.value = rest;
}

async function saveMove(point: StagePoint): Promise<void> {
  const moved = moves.value[point.id];
  const on = stage.value;
  if (moved === undefined || on === null) return;
  try {
    keepStage(await savePositions(on.id, { [point.id]: moved }));
    // Another move of the same dot may have begun while this one was being saved.
    if (moves.value[point.id] === moved) forgetMove(point.id);
  } catch (cause) {
    forgetMove(point.id);
    emit("failed", "Could not save that place", cause);
  }
}

async function reset(): Promise<void> {
  if (stage.value === null) return;
  try {
    keepStage(await resetPositions(stage.value.id));
    moves.value = {};
  } catch (cause) {
    emit("failed", "Could not reset the places", cause);
  }
}

function keepStage(next: Stage): void {
  stages.value = stages.value.map((candidate) => (candidate.id === next.id ? next : candidate));
}

/** Paints the field and the dots with the colors the lamps get. */
function draw(): void {
  const context = canvas.value?.getContext("2d") ?? null;
  if (context === null) return;
  const live = runsHere.value ? props.running : null;
  const { shader, speed, intensity } = live ?? choice.value;
  const look = { intensity, seed: live?.seed ?? PREVIEW_SEED };
  const time = timeAt(live === null ? { ...previewClock, speed } : live, performance.now());
  const field = context.createImageData(FIELD.width, FIELD.height);
  for (let row = 0; row < FIELD.height; row += 1) {
    for (let column = 0; column < FIELD.width; column += 1) {
      const at = { x: (column / (FIELD.width - 1)) * 2 - 1, y: 1 - (row / (FIELD.height - 1)) * 2 };
      field.data.set([...rgbBytes(evaluateShader(shader, at, time, look)), 255], (row * FIELD.width + column) * 4);
    }
  }
  context.putImageData(field, 0, 0);
  const dots = room.value?.querySelectorAll<HTMLElement>(".floor-dot") ?? [];
  dots.forEach((dot, index) => {
    const point = points.value[index];
    if (point !== undefined) dot.style.setProperty("--lamp", `rgb(${rgbBytes(evaluateShader(shader, point, time, look)).join(" ")})`);
  });
}

function animate(now: number): void {
  frame = requestAnimationFrame(animate);
  if (now - drawnAt < FRAME_MS) return;
  drawnAt = now;
  draw();
}

function followMotion(): void {
  cancelAnimationFrame(frame);
  if (stillPicture.matches) draw();
  else frame = requestAnimationFrame(animate);
}

// Without motion the picture changes only when something else does.
watch([points, choice, () => props.running], () => {
  if (stillPicture.matches) draw();
}, { flush: "post" });

onMounted(() => {
  void load();
  stillPicture.addEventListener("change", followMotion);
  followMotion();
});

onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  stillPicture.removeEventListener("change", followMotion);
});
</script>

<template>
  <section class="floorplan" aria-label="Floorplan">
    <div class="floor-head">
      <label>
        <span>Lamps</span>
        <select :value="stage?.id" :disabled="stage === null" @change="pickStage">
          <optgroup v-for="group in groups" :key="group.kind" :label="group.title">
            <option v-for="entry in group.stages" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
          </optgroup>
        </select>
      </label>
      <button type="button" class="ghost" :disabled="stage?.moved !== true" @click="reset">Reset places</button>
    </div>

    <p v-if="!loading && stage === null" class="muted">No room has a lamp that can dim.</p>
    <div v-show="stage !== null" class="floor-view">
      <div ref="room" class="floor-room" role="group" :aria-label="`${stage?.name ?? 'Room'} seen from above`">
        <canvas ref="canvas" :width="FIELD.width" :height="FIELD.height" aria-hidden="true" />
        <span class="floor-edge is-front" aria-hidden="true">Front</span>
        <span class="floor-edge is-back" aria-hidden="true">Back</span>
        <button
          v-for="point in points"
          :key="point.id"
          type="button"
          class="floor-dot"
          :class="{ 'is-moving': dragging === point.id, 'is-silent': point.reachable === false, 'is-named': points.length <= MOST_NAMES, 'is-low': point.y < -0.6, 'is-left': point.x < -0.6, 'is-right': point.x > 0.6 }"
          :style="dotStyle(point)"
          :aria-label="`${point.name}${point.reachable === false ? ', not answering' : ''}. Arrow keys move it.`"
          @pointerdown="grab(point, $event)"
          @pointermove="drag(point, $event)"
          @pointerup="drop(point)"
          @pointercancel="abandon(point)"
          @keydown="onDotKey(point, $event)"
          @keyup="saveMove(point)"
          @blur="dragging === null && saveMove(point)"
        >
          <span class="floor-dot-name">{{ point.name }}</span>
        </button>
      </div>
      <p class="floor-note">Drag each lamp to where it is in the room. The canvas shows {{ runsHere ? "what is on the lamps now" : "a preview, and the lamps do not change until you press Start" }}.</p>
    </div>

    <div class="floor-controls">
      <div class="floor-shaders" role="group" aria-label="Pattern">
        <button v-for="shader in SPATIAL_SHADERS" :key="shader" type="button" :aria-pressed="choice.shader === shader" @click="pickShader(shader)">
          <strong>{{ SHADER_NAMES[shader].name }}</strong>
          <span>{{ SHADER_NAMES[shader].detail }}</span>
        </button>
      </div>
      <label class="meter">
        <span class="meter-label"><span>Speed</span><span class="nums">{{ choice.speed.toFixed(2) }}×</span></span>
        <input
          class="range"
          type="range"
          :min="MIN_SPEED * 100"
          :max="MAX_SPEED * 100"
          step="5"
          :value="choice.speed * 100"
          :style="{ '--fill': `${((choice.speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100}%` }"
          aria-label="Pattern speed"
          @input="slide('speed', $event)"
          @change="retune"
        />
      </label>
      <label class="meter">
        <span class="meter-label"><span>Intensity</span><span class="nums">{{ Math.round(choice.intensity * 100) }}%</span></span>
        <input
          class="range"
          type="range"
          :min="MIN_INTENSITY * 100"
          max="100"
          step="5"
          :value="choice.intensity * 100"
          :style="{ '--fill': `${((choice.intensity - MIN_INTENSITY) / (1 - MIN_INTENSITY)) * 100}%` }"
          aria-label="Pattern intensity"
          @input="slide('intensity', $event)"
          @change="retune"
        />
      </label>
      <button v-if="runsHere" type="button" class="secondary floor-run" :disabled="disabled" @click="emit('stop')">Stop</button>
      <button v-else type="button" class="scene-apply floor-run" :disabled="disabled || stage === null" @click="start">Start in {{ stage?.name ?? "this room" }}</button>
      <div v-if="stage !== null" class="floor-note">
        <p v-if="stage.mode === 'stream'">Streams to these lamps 50 times a second.</p>
        <p v-else>No entertainment area has exactly these lamps, so they take turns and each one changes about every {{ secondsPerLamp(Math.max(1, answering)).toFixed(1) }} s.</p>
        <p v-if="choice.shader === 'storm'">Storm flashes, up to three times a second.</p>
        <p v-if="silent > 0">{{ silent === 1 ? "1 lamp here is" : `${silent} lamps here are` }} not answering.</p>
        <p>Stop puts the lamps back to how they were.</p>
      </div>
    </div>
  </section>
</template>
