<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { fetchHealth, type LampHealth } from "@/lib/api";
import { lampsWithDrops, offlineText, TAG_LABELS } from "@/lib/lamp-health";

const props = defineProps<{
  /** The lamps that do not answer now. The diary has something new when they change. */
  silentIds: readonly string[];
}>();

const lights = ref<LampHealth[] | null>(null);
const failed = ref(false);
let asked = 0;

const listed = computed(() => lampsWithDrops(lights.value ?? []));
const count = computed(() => {
  if (failed.value) return "Not available";
  if (lights.value === null) return "Loading";
  if (listed.value.length === 0) return "No drops";
  return `${listed.value.length} ${listed.value.length === 1 ? "lamp" : "lamps"}`;
});

watch(() => props.silentIds.join(), read, { immediate: true });

async function read(): Promise<void> {
  asked += 1;
  const mine = asked;
  try {
    const next = await fetchHealth();
    if (mine !== asked) return;
    lights.value = next;
    failed.value = false;
  } catch {
    if (mine === asked) failed.value = true;
  }
}

function dateText(at: string): string {
  return new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
</script>

<template>
  <details class="settings-card lamp-health">
    <summary>
      <h2>Lamp health (7d)</h2>{{ " " }}
      <span class="muted">{{ count }}</span>
    </summary>
    <p v-if="failed" class="muted">Could not read the health diary. Open Settings again to retry.</p>
    <p v-else-if="lights !== null && listed.length === 0" class="muted">No drops recorded in the last 7 days.</p>
    <template v-else>
      <ul>
        <li v-for="light in listed" :key="light.lightId">
          <span class="lamp-health-name">{{ light.name }}</span>
          <span class="zone-tag" :class="{ 'is-flaky': light.tag === 'flaky' }">{{ TAG_LABELS[light.tag] }}</span>
          <span class="muted nums">{{ light.drops7d }} {{ light.drops7d === 1 ? "drop" : "drops" }}, away {{ offlineText(light.totalOfflineMs7d) }}</span>
          <span v-if="light.lastChangedAt !== null" class="muted nums">
            {{ light.currentReachable === false ? "Dropped off" : "Came back" }} <time :datetime="light.lastChangedAt">{{ dateText(light.lastChangedAt) }}</time>
          </span>
        </li>
      </ul>
      <p v-if="listed.length > 0" class="muted lamp-health-note">The tag is a guess from the times. Hours away look like a wall switch. Many short gaps look like a weak signal.</p>
    </template>
  </details>
</template>
