<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

const props = defineProps<{
  open: boolean;
  /** The lamps are busy with another change. */
  disabled: boolean;
  /** True once the server has done what the sentence says. */
  run: (text: string) => Promise<boolean>;
}>();

const emit = defineEmits<{ close: [] }>();

const dialog = ref<HTMLDialogElement | null>(null);
const text = ref("");

watch(
  () => props.open,
  async (open) => {
    await nextTick();
    if (dialog.value === null) return;
    if (open && !dialog.value.open) dialog.value.showModal();
    if (!open && dialog.value.open) dialog.value.close();
  },
);

async function submit(): Promise<void> {
  const sentence = text.value.trim();
  if (sentence.length === 0 || !(await props.run(sentence))) return;
  text.value = "";
  emit("close");
}
</script>

<template>
  <dialog ref="dialog" class="command" aria-labelledby="command-title" @close="emit('close')" @click.self="emit('close')">
    <div class="command-body">
      <header class="command-header">
        <h2 id="command-title">Lighting command</h2>
        <button type="button" class="icon-button command-close" aria-label="Close" @click="emit('close')">×</button>
      </header>
      <p class="muted">Type the same sentence you would say, such as “turn the kitchen off”.</p>
      <form @submit.prevent="submit">
        <input v-model="text" type="text" autofocus aria-label="Lighting command" placeholder="set the living room to 40 percent" />
        <button type="submit" class="secondary" :disabled="disabled">Run</button>
      </form>
    </div>
  </dialog>
</template>
