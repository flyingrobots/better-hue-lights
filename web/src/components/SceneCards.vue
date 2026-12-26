<script setup lang="ts">
import { computed, nextTick } from "vue";
import type { HouseRoom, HouseScene, SceneColorShare } from "@/lib/api";
import type { HouseControl } from "@/lib/house-control";
import type { RoomsView } from "@/lib/rooms-view";
import { sceneSwatch } from "@/lib/scene-style";

const props = defineProps<{ control: HouseControl; view: RoomsView; room: HouseRoom }>();

const SHARE_CHIPS = 3;

const { store, previews } = props.control;
const { scenes, pins, query, pinnedOnly, canFilter, shownScenes, clearFilter, failedThumbs, thumbFailed, previewed } = props.view;

const pinCount = computed(() => scenes.value.filter((scene) => pins.value.includes(scene.id)).length);

function isPreview(scene: HouseScene): boolean {
  return previews.stateOf(props.room.id).previewSceneId === scene.id;
}

function isActive(scene: HouseScene): boolean {
  return previews.stateOf(props.room.id).activeSceneId === scene.id;
}

async function pin(scene: HouseScene, event: MouseEvent): Promise<void> {
  const button = event.currentTarget;
  const focused = button === document.activeElement;
  props.view.togglePin(scene);
  await nextTick();
  // The card moved in the page, which drops keyboard focus.
  if (focused && button instanceof HTMLElement) button.focus({ preventScroll: true });
}

/** Esc empties the filter first. With nothing to empty it keeps its page-wide meaning. */
function onFilterEscape(event: KeyboardEvent): void {
  if (query.value === "") return;
  event.preventDefault();
  event.stopPropagation();
  query.value = "";
}

/** The list is already filtered, so Enter only puts a phone keyboard away. */
function onFilterEnter(event: KeyboardEvent): void {
  if (event.target instanceof HTMLElement) event.target.blur();
}

function shareTitle(entry: SceneColorShare): string {
  const tone = entry.kelvin === null ? `${entry.label} · ${entry.hex}` : `${entry.kelvin} K`;
  const lights = entry.lights === 1 ? "1 light" : `${entry.lights} lights`;
  return `${tone} · ${entry.percent}% (${lights})`;
}

function moreShares(scene: HouseScene): number {
  return Math.max(0, scene.allocation.length - SHARE_CHIPS);
}

function brightnessLabel(scene: HouseScene): string {
  return scene.brightness === null ? "" : `${Math.round(scene.brightness)}%`;
}

function brightnessFill(scene: HouseScene): string {
  return scene.brightness === null ? "0%" : `${Math.min(100, Math.max(0, scene.brightness))}%`;
}
</script>

<template>
  <section class="scene-preview" :aria-label="`${room.name} scenes`">
    <h3 class="scene-heading">SCENES (3D PREVIEW)</h3>
    <p v-if="scenes.length === 0" class="muted">No scenes. Add some to this {{ room.kind }} in the Hue app.</p>
    <div v-if="canFilter" class="scene-filter" role="search">
      <input
        v-model="query"
        type="search"
        :placeholder="`Filter ${scenes.length} scenes`"
        :aria-label="`Filter ${room.name} scenes by name`"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="done"
        @keydown.esc="onFilterEscape"
        @keydown.enter="onFilterEnter"
      />
      <button type="button" class="ghost" :aria-pressed="pinnedOnly" aria-label="Pinned only" @click="pinnedOnly = !pinnedOnly">
        Pinned <span class="nums">{{ pinCount }}</span>
      </button>
    </div>
    <div v-if="shownScenes.length > 0" class="scene-grid">
      <div v-for="scene in shownScenes" :key="scene.id" class="scene-cell">
        <button
          type="button"
          class="scene-card"
          :class="{
            'is-active': isActive(scene) && !isPreview(scene),
            'is-preview': isPreview(scene),
          }"
          :aria-pressed="isPreview(scene) || isActive(scene)"
          :disabled="store.roomBusy(room)"
          @click="previews.preview(room, scene)"
        >
          <span class="scene-thumb">
            <img
              v-if="scene.thumbUrl && failedThumbs[scene.thumbUrl] !== true"
              :src="scene.thumbUrl"
              loading="lazy"
              decoding="async"
              :alt="`${scene.name} studio preview`"
              @error="thumbFailed(scene.thumbUrl)"
            />
            <span v-else class="scene-fallback" :style="{ background: sceneSwatch(scene.colors) }" />
            <span v-if="isPreview(scene)" class="scene-previewing">Previewing</span>
            <span
              v-else-if="isActive(scene)"
              class="scene-active"
              :class="{ 'is-muted': previewed !== null }"
            >
              <span class="scene-active-dot" aria-hidden="true" />
              Active
            </span>
          </span>
          <span class="scene-alloc" aria-hidden="true">
            <span
              v-for="(entry, index) in scene.allocation"
              :key="`${scene.id}-seg-${index}`"
              class="scene-alloc-seg"
              :style="{ flexGrow: entry.percent, background: entry.css }"
              :title="shareTitle(entry)"
            />
          </span>
          <span class="scene-footer">
            <strong>{{ scene.name }}</strong>
            <span class="scene-chips">
              <span v-for="(entry, index) in scene.allocation.slice(0, SHARE_CHIPS)" :key="`${scene.id}-chip-${index}`" class="scene-chip" :title="shareTitle(entry)">
                <span class="scene-chip-dot" :style="{ background: entry.css }" />
                <span class="nums">{{ entry.percent }}%</span>
              </span>
              <span v-if="moreShares(scene) > 0" class="scene-more">+{{ moreShares(scene) }}</span>
            </span>
            <span class="scene-brightness">
              <svg class="scene-brightness-icon" viewBox="0 0 24 24" title="Overall scene brightness" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M9 18h6" />
                <path d="M10 21h4" />
                <path d="M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V17h5v-1.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3z" />
              </svg>
              <span class="scene-brightness-track" aria-hidden="true">
                <span class="scene-brightness-fill" :style="{ width: brightnessFill(scene) }" />
              </span>
              <span class="nums scene-brightness-value">{{ brightnessLabel(scene) }}</span>
            </span>
          </span>
        </button>
        <div class="scene-thumb-bar">
          <span v-if="scene.dynamic" class="scene-dynamic">Dynamic</span>
          <button
            v-if="scene.hasPalette && previewed === null && isActive(scene)"
            type="button"
            class="scene-play"
            :disabled="store.roomBusy(room)"
            :aria-label="scene.dynamic ? `Stop ${scene.name} dynamic colors` : `Play ${scene.name} dynamic colors`"
            @click.stop="previews.toggleDynamic(room, scene)"
          >
            {{ scene.dynamic ? "Stop" : "Play Dynamic" }}
          </button>
        </div>
        <button
          type="button"
          class="scene-pin"
          :aria-pressed="pins.includes(scene.id)"
          :aria-label="`Pin ${scene.name}`"
          @click.stop="pin(scene, $event)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
            <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />
          </svg>
        </button>
      </div>
    </div>
    <div v-else-if="canFilter" class="scene-none">
      <p v-if="pinnedOnly && pinCount === 0">No pinned scenes in {{ room.name }} yet. Tap the star on a scene to pin it.</p>
      <p v-else>No {{ pinnedOnly ? "pinned " : "" }}scene matches “{{ query.trim() }}”.</p>
      <button type="button" class="ghost" @click="clearFilter">Show all</button>
    </div>
  </section>
</template>
