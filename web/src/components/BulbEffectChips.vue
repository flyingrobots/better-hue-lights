<script setup lang="ts">
import { NO_EFFECT } from "../../../src/bulb-effects";
import { effectLabel, type BulbEffects } from "@/lib/bulb-effects";

/** `name` is the lamp or the room, for a screen reader. */
defineProps<{ name: string; label: string; row: BulbEffects; disabled: boolean }>();
const emit = defineEmits<{ choose: [effect: string] }>();
</script>

<template>
  <div class="effects bulb-effects" role="group" :aria-label="`${name} bulb effects`">
    <span class="effects-label" aria-hidden="true">{{ label }}</span>
    <button type="button" class="ghost" :aria-pressed="row.off" :disabled="disabled" @click="emit('choose', NO_EFFECT)">Off</button>
    <button
      v-for="effect in row.effects"
      :key="effect.name"
      type="button"
      class="ghost"
      :aria-pressed="effect.active"
      :disabled="disabled"
      @click="emit('choose', effect.name)"
    >
      {{ effectLabel(effect.name) }}
    </button>
  </div>
</template>
