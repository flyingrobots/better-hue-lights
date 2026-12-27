<script setup lang="ts">
import { computed } from "vue";
import type { House, Space } from "@/lib/api";
import { FIXED_SPACES } from "@/lib/spaces";
import { matchesHouse } from "../../../src/space-match";

const props = defineProps<{
  spaces: readonly Space[];
  house: House | null;
  /** The space that can be taken back. */
  undoable: { title: string } | null;
  /** The lamps are busy with another change. */
  disabled: boolean;
}>();

const emit = defineEmits<{
  choose: [space: Space];
  undo: [];
  edit: [space: Space];
  saveCurrent: [];
}>();

const active = computed(() => {
  const { house } = props;
  return house === null ? [] : props.spaces.filter((space) => matchesHouse(space.actions, house)).map((space) => space.id);
});
</script>

<template>
  <section class="space-grid" aria-label="Spaces">
    <div v-for="space in spaces" :key="space.id" class="space-cell">
      <button type="button" class="space-card" :class="{ 'is-active': active.includes(space.id) }" :disabled="disabled" @click="emit('choose', space)">
        <strong>{{ space.title }}</strong>
        <span>{{ space.detail }}</span>
        <span v-if="active.includes(space.id)" class="status">Active</span>
      </button>
      <button v-if="!FIXED_SPACES.includes(space.id)" type="button" class="space-edit" :aria-label="`Edit ${space.title}`" @click="emit('edit', space)">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 20h4L19 9l-4-4L4 16z" />
          <path d="M13 7l4 4" />
        </svg>
      </button>
    </div>
    <button type="button" class="space-add" @click="emit('saveCurrent')">+ Save current</button>
  </section>
  <!-- Below the cards, so that they do not move under a finger when it appears. -->
  <div v-if="undoable !== null" class="space-undo">
    <button type="button" class="ghost" :disabled="disabled" @click="emit('undo')">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 14 4 9l5-5" />
        <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
      </svg>
      <span>Undo "{{ undoable.title }}"</span>
    </button>
  </div>
</template>
