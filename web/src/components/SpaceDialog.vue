<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { HouseRoom, Space } from "@/lib/api";
import { lampSwatch } from "@/lib/lamp-color";
import type { SpaceList } from "@/lib/space-list";
import { PRESET_SPACES, spaceActions, spaceRows, type SpaceRow } from "@/lib/spaces";

const props = defineProps<{
  /** The space being named or edited, or null while the dialog is closed. A null `space` saves the current state as a new one. */
  target: { space: Space | null } | null;
  rooms: readonly HouseRoom[];
  list: SpaceList;
}>();

const emit = defineEmits<{ close: [] }>();

const { saving } = props.list;
const dialog = ref<HTMLDialogElement | null>(null);
const edit = ref<{ space: Space | null; title: string; rows: SpaceRow[] } | null>(null);
const confirmingDelete = ref(false);

const doesNothing = computed(() => edit.value !== null && edit.value.space !== null && edit.value.rows.every((row) => row.power === "leave"));

watch(
  () => props.target,
  async (target) => {
    confirmingDelete.value = false;
    const space = target?.space ?? null;
    edit.value = target === null ? null : { space, title: space?.title ?? "", rows: space === null ? [] : spaceRows(space.actions, props.rooms) };
    await nextTick();
    if (dialog.value === null) return;
    if (target !== null && !dialog.value.open) dialog.value.showModal();
    if (target === null && dialog.value.open) dialog.value.close();
  },
);

async function submit(): Promise<void> {
  if (edit.value === null || edit.value.title.trim() === "" || doesNothing.value) return;
  const { space, title, rows } = edit.value;
  const saved = await props.list.save(space === null ? { title, current: true } : { id: space.id, title, actions: spaceActions(rows, space.actions) });
  if (saved) emit("close");
}

async function remove(space: Space): Promise<void> {
  if (!confirmingDelete.value) {
    confirmingDelete.value = true;
    return;
  }
  if (await props.list.remove(space.id)) emit("close");
}

function rowSwatch(row: SpaceRow): string {
  return lampSwatch({ on: row.power === "on", color: true, xy: row.color.xy ?? null, mirek: row.color.mirek ?? null });
}
</script>

<template>
  <dialog ref="dialog" class="command" aria-labelledby="space-title" @close="emit('close')" @click.self="emit('close')">
    <div v-if="edit !== null" class="command-body">
      <header class="command-header">
        <h2 id="space-title">{{ edit.space === null ? "Save current" : `Edit ${edit.space.title}` }}</h2>
        <button type="button" class="icon-button command-close" aria-label="Close" @click="emit('close')">×</button>
      </header>
      <p v-if="edit.space === null" class="muted">Saves each room's power, brightness, and color as they are now. A room with several colors is saved as one.</p>
      <form @submit.prevent="submit">
        <label class="space-name">
          Name
          <input v-model="edit.title" type="text" maxlength="40" required :autofocus="edit.space === null" placeholder="Movie night" />
        </label>
        <ul v-if="edit.space !== null" class="space-rows">
          <li v-for="row in edit.rows" :key="row.roomId">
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
        <p v-if="doesNothing" class="muted">Set at least one room to On or Off.</p>
        <div class="space-dialog-actions">
          <button
            v-if="edit.space !== null && !PRESET_SPACES.includes(edit.space.id)"
            type="button"
            class="ghost space-delete"
            :disabled="saving"
            @click="remove(edit.space)"
          >
            {{ confirmingDelete ? "Tap again to delete" : "Delete" }}
          </button>
          <button type="submit" class="scene-apply" :disabled="saving || doesNothing || edit.title.trim() === ''">Save</button>
        </div>
      </form>
    </div>
  </dialog>
</template>
