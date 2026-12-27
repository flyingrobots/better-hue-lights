<script setup lang="ts">
import { computed } from "vue";
import type { HouseRoom, HouseScene } from "@/lib/api";
import BulbEffectChips from "@/components/BulbEffectChips.vue";
import BrightnessMeter from "@/components/BrightnessMeter.vue";
import ColorPicker from "@/components/ColorPicker.vue";
import LightCards from "@/components/LightCards.vue";
import RoomSwitcher from "@/components/RoomSwitcher.vue";
import SceneCards from "@/components/SceneCards.vue";
import { roomBulbEffects } from "@/lib/bulb-effects";
import type { HouseControl } from "@/lib/house-control";
import { anyOn, averageBrightness, canDim, roomSwatch } from "@/lib/house-view";
import { roomColor } from "@/lib/room-color";
import type { RoomsView } from "@/lib/rooms-view";
import { sceneSwatch } from "@/lib/scene-style";

const props = defineProps<{ control: HouseControl; view: RoomsView }>();

const EFFECTS = ["breathe", "chase", "ember", "tide", "aurora"] as const;
const FADES = [
  { label: "Instant", ms: 0 },
  { label: "5s", ms: 5_000 },
  { label: "1m", ms: 60_000 },
  { label: "10m", ms: 600_000 },
  { label: "30m", ms: 1_800_000 },
] as const;

const { store, moving, previews, colors, toggleRoom, setRoomEffect } = props.control;
const { runningEffect } = store;
const { room, lights, scenes, tab, colorOpen, drafts, pickerStyle, previewed, revertPreview, fadeMs, applyPreview } = props.view;

const bulbEffects = computed(() => roomBulbEffects(lights.value));
const shownColor = computed(() => roomColor(lights.value));

async function dim(target: HouseRoom, level: number): Promise<void> {
  await props.control.dimRoom(target, level);
  drafts.drop(`room:${target.id}`);
}

function previewSwatch(scene: HouseScene): string {
  return scene.allocation[0]?.css ?? sceneSwatch(scene.colors);
}
</script>

<template>
  <section class="rooms-layout" aria-label="Rooms">
    <RoomSwitcher :control="control" :view="view" />

    <article v-if="room" class="room">
      <header class="room-header">
        <div class="row">
          <div class="room-title">
            <h2>{{ room.name }}</h2>
            <span v-if="room.kind === 'zone'" class="zone-tag">Zone</span>
          </div>
          <div class="row-actions">
            <button
              v-if="shownColor !== null"
              type="button"
              class="ghost color-toggle"
              :aria-expanded="colorOpen"
              aria-controls="room-color"
              :aria-label="`Temp / Color for ${room.name}`"
              @click="colorOpen = !colorOpen"
            >
              <span class="lamp-swatch" :style="{ background: roomSwatch(lights) }" aria-hidden="true" />
              Temp / Color
            </button>
            <button
              type="button"
              class="switch"
              role="switch"
              :aria-checked="anyOn(lights)"
              :aria-label="`${room.name} power`"
              :disabled="store.roomBusy(room)"
              @click="toggleRoom(room)"
            />
          </div>
        </div>
        <BrightnessMeter
          v-if="canDim(lights)"
          :name="room.name"
          :level="drafts.shown(`room:${room.id}`, averageBrightness(lights))"
          :disabled="store.roomBusy(room)"
          @drag="drafts.drag(`room:${room.id}`, $event)"
          @commit="dim(room, $event)"
        />
        <div v-if="colorOpen && shownColor !== null" id="room-color">
          <ColorPicker
            :key="room.id"
            v-model:picker-style="pickerStyle"
            :target-id="`room:${room.id}`"
            :label="room.name"
            v-bind="shownColor"
            :disabled="store.roomPickerBusy(room)"
            @move="colors.move"
            @commit="colors.commit"
            @cancel="colors.cancel"
          />
        </div>
      </header>

      <div class="segment room-tabs" role="tablist" :aria-label="`${room.name} sections`">
        <button type="button" role="tab" :aria-selected="tab === 'scenes'" :aria-pressed="tab === 'scenes'" @click="tab = 'scenes'">
          Scenes ({{ scenes.length }})
        </button>
        <button type="button" role="tab" :aria-selected="tab === 'lights'" :aria-pressed="tab === 'lights'" @click="tab = 'lights'">
          Lights ({{ lights.length }})
        </button>
      </div>

      <SceneCards v-if="tab === 'scenes'" :control="control" :view="view" :room="room" />

      <div v-if="tab === 'scenes'" class="effects" :aria-label="`${room.name} effects`">
        <span class="effects-label">Effects</span>
        <button
          v-for="effect in EFFECTS"
          :key="effect"
          type="button"
          class="ghost"
          :aria-pressed="runningEffect?.roomId === room.id && runningEffect.animation === effect"
          @click="moving.startEffect(room, effect)"
        >
          {{ effect }}
        </button>
        <button
          type="button"
          class="ghost"
          :disabled="runningEffect === null"
          @click="moving.stopEffect"
        >
          Stop
        </button>
      </div>

      <BulbEffectChips v-if="tab === 'scenes' && bulbEffects" :name="room.name" label="Bulb effects" :row="bulbEffects" :disabled="store.roomBusy(room)" @choose="setRoomEffect(room, $event)" />

      <LightCards v-if="tab === 'lights'" :control="control" :view="view" :room="room" />

      <div v-if="previewed" class="scene-confirm" role="status">
        <p class="scene-confirm-label">
          <span class="scene-confirm-dot" :style="{ background: previewSwatch(previewed) }" />
          Previewing "{{ previewed.name }}"
        </p>
        <label class="scene-fade">
          Fade
          <select v-model="fadeMs" :disabled="store.roomBusy(room)">
            <option v-for="fade in FADES" :key="fade.ms" :value="fade.ms">{{ fade.label }}</option>
          </select>
        </label>
        <div class="scene-confirm-actions">
          <button
            v-if="previewed.hasPalette"
            type="button"
            class="ghost scene-confirm-play"
            :disabled="store.roomBusy(room)"
            @click="previews.toggleDynamic(room, previewed)"
          >
            {{ previewed.dynamic ? "Stop Dynamic" : "Play Dynamic" }}
          </button>
          <button type="button" class="ghost" :disabled="store.roomBusy(room)" @click="revertPreview">Cancel</button>
          <button type="button" class="scene-apply" :disabled="store.roomBusy(room)" @click="applyPreview">Apply</button>
        </div>
      </div>
    </article>
  </section>
</template>
