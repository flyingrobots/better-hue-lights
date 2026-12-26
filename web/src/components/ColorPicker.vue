<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { Gamut } from "@/lib/api";
import {
  COLOR_SWATCHES,
  colorToXy,
  sameGamut,
  shownKelvin,
  trackForVividness,
  vividnessForTrack,
  whiteRange,
  whiteStops,
  whiteTrack,
  xyToColor,
  type ColorChoice,
  type PickedColor,
  type WhiteStop,
  type Xy,
} from "@/lib/color-picker";
import { mirekToCss, xyToCss } from "@/lib/lamp-color";
import { padImage } from "@/lib/pad-image";
import { PICKER_STYLES, type PickerStyle } from "@/lib/picker-style";

type Mode = "color" | "white";

const props = defineProps<{
  /** Sent back with every event, so a late commit still reaches the lamp or room it was made for. */
  targetId: string;
  label: string;
  color: boolean;
  xy: Xy | null;
  /** Null while the lamp shows a color. */
  mirek: number | null;
  mirekMin: number | null;
  mirekMax: number | null;
  gamut: Gamut | null;
  disabled: boolean;
}>();

/** Shared by every picker on the page. */
const pickerStyle = defineModel<PickerStyle>("pickerStyle", { required: true });

const emit = defineEmits<{
  move: [targetId: string, choice: ColorChoice];
  commit: [targetId: string, choice: ColorChoice];
  cancel: [targetId: string];
}>();

const DEFAULT_HUE = 70;
const DEFAULT_MIREK = 370;
/** One arrow key press on the pad, in degrees of hue and in percent of its height. */
const PAD_STEPS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowDown: [0, -5], ArrowUp: [0, 5] };

const tab = ref<Mode>("color");
const hue = ref(DEFAULT_HUE);
/** Position on the vividness track from 0 to 100, not the vividness itself. */
const vividAt = ref(100);
const warmth = ref(DEFAULT_MIREK);
let dirty = false;
let lastSent: ColorChoice | null = null;

/** Every answer from the server brings a new copy of the gamut. Keeping the old one saves repainting the bars. */
const gamut = computed<Gamut | null>((old) => (old !== undefined && sameGamut(old, props.gamut) ? old : props.gamut));
const range = computed(() => whiteRange(props.mirekMin, props.mirekMax));
const stops = computed(() => (range.value === null ? [] : whiteStops(range.value)));
const mode = computed<Mode>(() => {
  if (!props.color) return "white";
  return range.value === null ? "color" : tab.value;
});
const vividness = computed(() => vividnessForTrack(vividAt.value / 100));
const swatch = computed(() => (mode.value === "white" ? mirekToCss(warmth.value) : cssFor(hue.value, vividness.value)));
const hueBar = computed(() => `linear-gradient(to right, ${Array.from({ length: 37 }, (_, step) => cssFor(step * 10, 1)).join(", ")})`);
const swatches = computed(() =>
  COLOR_SWATCHES.map((entry) => {
    const xy = colorToXy(entry, gamut.value);
    return { ...entry, xy, css: xyToCss(xy.x, xy.y) };
  }),
);
const vividBar = computed(
  () => `linear-gradient(to right, ${Array.from({ length: 11 }, (_, step) => cssFor(hue.value, vividnessForTrack(step / 10))).join(", ")})`,
);
const whiteBar = computed(() => {
  const span = range.value;
  if (span === null) return "none";
  const at = (step: number): string => mirekToCss(span.max - ((span.max - span.min) * step) / 10);
  return `linear-gradient(to right, ${Array.from({ length: 11 }, (_, step) => at(step)).join(", ")})`;
});

function cssFor(atHue: number, atVividness: number): string {
  const xy = colorToXy({ hue: atHue, vividness: atVividness }, gamut.value);
  return xyToCss(xy.x, xy.y);
}

function choice(): ColorChoice {
  if (mode.value === "white") return { mirek: warmth.value };
  const xy = colorToXy({ hue: hue.value, vividness: vividness.value }, gamut.value);
  return { xy: { x: round4(xy.x), y: round4(xy.y) } };
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Moves the sliders to what the lamp reports. */
function followLamp(): void {
  lastSent = null;
  const picked = props.xy === null ? null : xyToColor(props.xy);
  if (props.mirek !== null) {
    tab.value = "white";
    if (range.value !== null) warmth.value = Math.min(range.value.max, Math.max(range.value.min, props.mirek));
    // Start the Color tab at full strength. The xy of a white is pale, and the first touch of Hue would look white.
    if (picked !== null) hue.value = Math.round(picked.hue);
    vividAt.value = 100;
    return;
  }
  tab.value = "color";
  if (picked === null) return;
  if (picked.vividness > 0.02) hue.value = Math.round(picked.hue);
  vividAt.value = Math.round(trackForVividness(picked.vividness) * 100);
}

/** True when the lamp reports what was just sent, give or take the bridge's rounding. */
function lampAgrees(): boolean {
  if (lastSent === null) return false;
  if ("mirek" in lastSent) return props.mirek !== null && Math.abs(props.mirek - lastSent.mirek) <= 2;
  if (props.mirek !== null || props.xy === null) return false;
  return Math.hypot(props.xy.x - lastSent.xy.x, props.xy.y - lastSent.xy.y) < 0.01;
}

// One getter for each value. A single getter for all three makes a new list each time, which always counts as a change, and
// then a write to any lamp would send this picker back to the lamp's mode.
watch(
  [() => props.xy?.x, () => props.xy?.y, () => props.mirek],
  () => {
    if (!dirty && !lampAgrees()) followLamp();
  },
);

function sliderValue(event: Event): number | null {
  if (!(event.target instanceof HTMLInputElement)) return null;
  const value = Number(event.target.value);
  return Number.isFinite(value) ? value : null;
}

function slide(target: "hue" | "vivid" | "white", event: Event): void {
  const value = sliderValue(event);
  if (value === null) return;
  if (target === "hue") hue.value = value;
  else if (target === "vivid") vividAt.value = value;
  else if (range.value !== null) warmth.value = whiteTrack(value, range.value);
  preview();
}

function preview(): void {
  dirty = true;
  emit("move", props.targetId, choice());
}

function padDown(event: PointerEvent): void {
  if (props.disabled || !event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  padMove(event);
}

function padMove(event: PointerEvent): void {
  const pad = event.currentTarget;
  if (!(pad instanceof HTMLElement) || !pad.hasPointerCapture(event.pointerId)) return;
  const box = pad.getBoundingClientRect();
  movePad(((event.clientX - box.left) / box.width) * 360, (1 - (event.clientY - box.top) / box.height) * 100);
}

function padKey(event: KeyboardEvent): void {
  const step = PAD_STEPS[event.key];
  if (step === undefined) return;
  // The page moves between rooms on the up and down arrows.
  event.preventDefault();
  event.stopPropagation();
  if (!props.disabled) movePad(hue.value + step[0], vividAt.value + step[1]);
}

function movePad(toHue: number, toVividAt: number): void {
  hue.value = Math.round(Math.min(360, Math.max(0, toHue)));
  vividAt.value = Math.round(Math.min(100, Math.max(0, toVividAt)));
  preview();
}

/** A range input skips `change` when a drag ends where it began, so pointer-up and blur commit as well. */
function release(): void {
  if (!dirty) return;
  send();
}

/** The browser took the touch for a scroll. */
function abandon(): void {
  if (!dirty) return;
  dirty = false;
  emit("cancel", props.targetId);
  followLamp();
}

function pickStop(stop: WhiteStop): void {
  warmth.value = stop.mirek;
  send();
}

function pickSwatch(color: PickedColor): void {
  hue.value = color.hue;
  vividAt.value = Math.round(trackForVividness(color.vividness) * 100);
  send();
}

function shows(xy: Xy): boolean {
  return props.mirek === null && props.xy !== null && Math.hypot(props.xy.x - xy.x, props.xy.y - xy.y) < 0.01;
}

function send(): void {
  dirty = false;
  const value = choice();
  lastSent = value;
  emit("commit", props.targetId, value);
}

followLamp();
onBeforeUnmount(release);
</script>

<template>
  <div class="picker" role="group" :aria-label="`${label} color`">
    <div class="picker-head">
      <div v-if="color && range !== null" class="segment" role="tablist" :aria-label="`${label} color mode`">
        <button type="button" role="tab" :aria-selected="mode === 'color'" @click="tab = 'color'">Color</button>
        <button type="button" role="tab" :aria-selected="mode === 'white'" @click="tab = 'white'">White</button>
      </div>
      <span v-else class="picker-only">{{ mode === "color" ? "Color" : "White" }}</span>
      <span class="picker-swatch" :style="{ background: swatch }" aria-hidden="true" />
    </div>

    <div v-if="mode === 'color'" class="segment picker-styles" role="group" :aria-label="`${label} color picker style`">
      <button v-for="style in PICKER_STYLES" :key="style.id" type="button" :aria-pressed="pickerStyle === style.id" @click="pickerStyle = style.id">
        {{ style.label }}
      </button>
    </div>

    <div
      v-if="mode === 'color' && pickerStyle === 'pad'"
      class="picker-pad"
      role="slider"
      :tabindex="disabled ? -1 : 0"
      :aria-disabled="disabled"
      :aria-label="`${label} hue and vividness`"
      aria-roledescription="2D slider"
      aria-valuemin="0"
      aria-valuemax="360"
      :aria-valuenow="hue"
      :aria-valuetext="`${hue} degrees, ${Math.round(vividness * 100)} percent vivid`"
      :style="{ backgroundImage: padImage(gamut) }"
      @pointerdown="padDown"
      @pointermove="padMove"
      @pointerup="release"
      @pointercancel="abandon"
      @keydown="padKey"
      @keyup="release"
      @blur="release"
    >
      <span class="picker-pad-thumb" :style="{ left: `${hue / 3.6}%`, top: `${100 - vividAt}%`, background: swatch }" />
    </div>

    <div v-else-if="mode === 'color' && pickerStyle === 'swatches'" class="picker-chips">
      <button
        v-for="chip in swatches"
        :key="chip.name"
        type="button"
        :aria-pressed="shows(chip.xy)"
        :disabled="disabled"
        @click="pickSwatch(chip)"
      >
        <span class="picker-chip" :style="{ background: chip.css }" aria-hidden="true" />
        {{ chip.name }}
      </button>
    </div>

    <template v-else-if="mode === 'color'">
      <label class="meter">
        <span class="meter-label">
          <span>Hue</span>
          <span class="nums">{{ hue }}°</span>
        </span>
        <input
          class="range range-pick"
          type="range"
          min="0"
          max="360"
          step="1"
          :value="hue"
          :style="{ '--bar': hueBar, '--thumb': cssFor(hue, 1) }"
          :aria-label="`${label} hue`"
          :aria-valuetext="`${hue} degrees`"
          :disabled="disabled"
          @input="slide('hue', $event)"
          @change="release"
          @pointerup="release"
          @pointercancel="abandon"
          @blur="release"
        />
      </label>
      <label class="meter">
        <span class="meter-label">
          <span>Vividness</span>
          <span class="nums">{{ Math.round(vividness * 100) }}%</span>
        </span>
        <input
          class="range range-pick"
          type="range"
          min="0"
          max="100"
          step="1"
          :value="vividAt"
          :style="{ '--bar': vividBar, '--thumb': swatch }"
          :aria-label="`${label} vividness`"
          :aria-valuetext="`${Math.round(vividness * 100)} percent`"
          :disabled="disabled"
          @input="slide('vivid', $event)"
          @change="release"
          @pointerup="release"
          @pointercancel="abandon"
          @blur="release"
        />
      </label>
    </template>

    <template v-else-if="range !== null">
      <label class="meter">
        <span class="meter-label">
          <span>Warm to cool</span>
          <span class="nums">{{ shownKelvin(warmth) }}K</span>
        </span>
        <input
          class="range range-pick"
          type="range"
          :min="range.min"
          :max="range.max"
          step="1"
          :value="whiteTrack(warmth, range)"
          :style="{ '--bar': whiteBar, '--thumb': swatch }"
          :aria-label="`${label} warmth`"
          :aria-valuetext="`${shownKelvin(warmth)} kelvin`"
          :disabled="disabled"
          @input="slide('white', $event)"
          @change="release"
          @pointerup="release"
          @pointercancel="abandon"
          @blur="release"
        />
      </label>
      <div class="picker-stops">
        <button
          v-for="stop in stops"
          :key="stop.name"
          type="button"
          class="ghost"
          :aria-pressed="mirek !== null && Math.abs(mirek - stop.mirek) <= 2"
          :disabled="disabled"
          @click="pickStop(stop)"
        >
          <span>{{ stop.name }}</span>
          <span class="nums">{{ stop.kelvin }}K</span>
        </button>
      </div>
    </template>
  </div>
</template>
