import { ref } from "vue";

/** Longer than the gap between a slider's release and its change event, which reads the value back from the slider. */
const RELEASE_MS = 300;

/** What a slider shows while it is dragged, before anything is written. Each key names what it dims, such as `room:<id>`. */
export type SliderDrafts = {
  shown: (key: string, otherwise: number) => number;
  drag: (key: string, value: number) => void;
  drop: (key: string) => void;
  /** For the end of any drag. One that ends where it began sends no change event, and its draft would hide live updates from then on. */
  released: () => void;
  close: () => void;
};

export function createSliderDrafts(ports: { setTimer: (run: () => void, ms: number) => () => void; isWriting: (key: string) => boolean }): SliderDrafts {
  const drafts = ref<Record<string, number>>({});
  let stopTimer: (() => void) | null = null;

  function drop(key: string): void {
    const { [key]: _dropped, ...rest } = drafts.value;
    drafts.value = rest;
  }

  return {
    shown: (key, otherwise) => drafts.value[key] ?? otherwise,
    drag(key, value) {
      stopTimer?.();
      drafts.value = { ...drafts.value, [key]: value };
    },
    drop,
    released() {
      stopTimer?.();
      stopTimer = ports.setTimer(() => {
        for (const key of Object.keys(drafts.value)) if (!ports.isWriting(key)) drop(key);
      }, RELEASE_MS);
    },
    close: () => stopTimer?.(),
  };
}
