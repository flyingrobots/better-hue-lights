<script setup lang="ts">
import { computed } from "vue";
import LampHealth from "@/components/LampHealth.vue";
import type { HouseLight } from "@/lib/api";
import type { ThemeChoice } from "@/lib/theme";

const props = defineProps<{
  silentLights: readonly HouseLight[];
  theme: ThemeChoice;
  /** The lamps are busy with a change. */
  disabled: boolean;
}>();

const emit = defineEmits<{
  theme: [choice: ThemeChoice];
  refresh: [];
  command: [];
}>();

const problem = computed(() => props.silentLights.length > 0);
const silentIds = computed(() => props.silentLights.map((light) => light.id));
</script>

<template>
  <section class="stack" aria-label="Settings">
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

    <LampHealth :silent-ids="silentIds" />

    <div class="settings-card">
      <div class="segment segment-fit" role="group" aria-label="Theme">
        <button type="button" :aria-pressed="theme === 'light'" @click="emit('theme', 'light')">Light</button>
        <button type="button" :aria-pressed="theme === 'dark'" @click="emit('theme', 'dark')">Dark</button>
        <button type="button" :aria-pressed="theme === 'system'" @click="emit('theme', 'system')">System</button>
      </div>
      <div class="actions">
        <button type="button" class="secondary" :disabled="disabled" @click="emit('refresh')">Refresh</button>
        <button type="button" class="secondary" @click="emit('command')">Command</button>
      </div>
    </div>
  </section>
</template>
