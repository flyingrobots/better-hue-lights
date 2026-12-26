<script setup lang="ts">
const props = defineProps<{
  /** What it dims, for a screen reader. */
  name: string;
  level: number;
  disabled: boolean;
  fillColor?: string;
}>();

const emit = defineEmits<{
  /** The slider moved. Nothing is written yet. */
  drag: [level: number];
  commit: [level: number];
}>();

function levelOf(event: Event): number | null {
  if (!(event.target instanceof HTMLInputElement)) return null;
  const level = Number(event.target.value);
  return Number.isFinite(level) ? level : null;
}

function onInput(event: Event): void {
  const level = levelOf(event);
  if (level !== null) emit("drag", level);
}

function onChange(event: Event): void {
  const level = levelOf(event);
  if (level !== null) emit("commit", level);
}

function style(): Record<string, string> {
  const fill = { "--fill": `${props.level}%` };
  return props.fillColor === undefined ? fill : { ...fill, "--fill-color": props.fillColor };
}
</script>

<template>
  <label class="meter">
    <span class="meter-label">
      <span>Brightness</span>
      <span class="nums">{{ level }}%</span>
    </span>
    <input
      class="range"
      type="range"
      min="1"
      max="100"
      step="1"
      :value="level"
      :style="style()"
      :aria-label="`${name} brightness`"
      :disabled="disabled"
      @input="onInput"
      @change="onChange"
    />
  </label>
</template>
