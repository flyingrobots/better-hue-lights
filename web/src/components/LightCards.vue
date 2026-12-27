<script setup lang="ts">
import type { HouseLight, HouseRoom } from "@/lib/api";
import BulbEffectChips from "@/components/BulbEffectChips.vue";
import ColorPicker from "@/components/ColorPicker.vue";
import BrightnessMeter from "@/components/BrightnessMeter.vue";
import { lampBulbEffects } from "@/lib/bulb-effects";
import type { HouseControl } from "@/lib/house-control";
import { lampModeLabel, lampSliderColor, lampSwatch } from "@/lib/lamp-color";
import type { RoomsView } from "@/lib/rooms-view";

const props = defineProps<{ control: HouseControl; view: RoomsView; room: HouseRoom }>();

const { store, colors, toggleLight, setLightEffect } = props.control;
const { lights, drafts, pickerStyle } = props.view;

async function dim(light: HouseLight, level: number): Promise<void> {
  await props.control.dimLight(light, level);
  drafts.drop(`light:${light.id}`);
}
</script>

<template>
  <div class="light-grid">
    <article v-for="light in lights" :key="light.id" class="light-card">
      <div class="row">
        <div class="light-title">
          <span
            class="lamp-swatch"
            :class="{ 'is-on': light.on }"
            :style="{ background: lampSwatch(light), '--lamp-glow': lampSwatch(light) }"
            :title="lampModeLabel(light)"
          />
          <h3>{{ light.name }}<template v-if="light.reachable === false">, not answering</template></h3>
          <span v-if="room.kind === 'zone' && light.roomName !== null" class="lamp-room">{{ light.roomName }}</span>
          <span v-if="lampModeLabel(light)" class="lamp-mode">{{ lampModeLabel(light) }}</span>
        </div>
        <button
          type="button"
          class="switch"
          role="switch"
          :aria-checked="light.on"
          :aria-label="`${light.name} power`"
          :disabled="store.lightBusy(light)"
          @click="toggleLight(light)"
        />
      </div>
      <BrightnessMeter
        v-if="light.dimmable"
        :name="light.name"
        :level="drafts.shown(`light:${light.id}`, Math.round(light.brightness ?? 0))"
        :fill-color="lampSliderColor(light)"
        :disabled="!light.on || store.lightBusy(light)"
        @drag="drafts.drag(`light:${light.id}`, $event)"
        @commit="dim(light, $event)"
      />
      <ColorPicker
        v-if="light.capabilities !== 'switch' && light.capabilities !== 'dimmable'"
        v-model:picker-style="pickerStyle"
        :target-id="`light:${light.id}`"
        :label="light.name"
        :color="light.color"
        :xy="light.xy"
        :mirek="light.mirek"
        :mirek-min="light.mirekMin"
        :mirek-max="light.mirekMax"
        :gamut="light.gamut"
        :disabled="store.lightPickerBusy(light)"
        @move="colors.move"
        @commit="colors.commit"
        @cancel="colors.cancel"
      />
      <BulbEffectChips v-if="light.effects.length > 0" :name="light.name" label="Effects" :row="lampBulbEffects(light)" :disabled="store.lightBusy(light)" @choose="setLightEffect(light, $event)" />
    </article>
  </div>
</template>
