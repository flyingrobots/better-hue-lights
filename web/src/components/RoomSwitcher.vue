<script setup lang="ts">
import { computed } from "vue";
import type { HouseRoom } from "@/lib/api";
import type { HouseControl } from "@/lib/house-control";
import { anyOn, averageBrightness, canDim, lightsIn } from "@/lib/house-view";
import type { RoomsView } from "@/lib/rooms-view";

const props = defineProps<{ control: HouseControl; view: RoomsView }>();

const { store, toggleRoom } = props.control;
const { room: selected, select } = props.view;

const groups = computed(() =>
  [
    { title: "Rooms", rooms: listed("room") },
    { title: "Zones", rooms: listed("zone") },
  ].filter((group) => group.rooms.length > 0),
);

function listed(kind: HouseRoom["kind"]) {
  return store.rooms.value
    .filter((room) => room.kind === kind)
    .map((room) => {
      const lights = lightsIn(store.house.value, room);
      const on = anyOn(lights);
      return { room, on, level: on && canDim(lights) ? averageBrightness(lights) : null };
    });
}
</script>

<template>
  <nav class="room-switcher" aria-label="Room switcher">
    <div v-for="group in groups" :key="group.title" class="room-group" role="group" :aria-label="group.title">
      <span v-if="group.title === 'Zones'" class="room-group-title" aria-hidden="true">Zones</span>
      <div v-for="{ room, on, level } in group.rooms" :key="room.id" class="room-switch" :class="{ 'is-active': selected?.id === room.id }">
        <button type="button" class="room-switch-main" :aria-pressed="selected?.id === room.id" :data-room-id="room.id" @click="select(room.id)">
          <span class="room-dot" :class="{ 'is-on': on }" />
          <span class="room-switch-name">{{ room.name }}</span>
          <span v-if="level !== null" class="nums room-switch-level">{{ level }}%</span>
        </button>
        <button
          type="button"
          class="switch"
          role="switch"
          :aria-checked="on"
          :aria-label="`${room.name} power`"
          :disabled="store.roomBusy(room)"
          @click.stop="toggleRoom(room)"
        />
      </div>
    </div>
  </nav>
</template>
