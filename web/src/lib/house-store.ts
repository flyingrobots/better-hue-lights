import { computed, ref, shallowRef, type ComputedRef, type Ref } from "vue";
import type { ActiveAnimation, House, HouseLight, HousePatch, HouseRoom, RunningPattern, SpatialStatus } from "./api";
import { writeReaches } from "./lamp-overlap";
import { createEchoHold, isOlder, mergeHousePatch } from "./live-house";

/** How long a finished write stays on screen over late reports of the steps before it. */
const ECHO_HOLD_MS = 1500;

export type Change = (house: House) => House;

/** How the page tells a person about a request. */
export type Notices = {
  failed: (title: string, cause: unknown) => void;
  /** The bridge took the request but reported problems. The list can be empty. */
  warned: (warnings: readonly string[]) => void;
};

export type HouseStorePorts = {
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  notices: Notices;
};

/** One write under way. Until `release` it keeps other writes off its lamps, and its change is on screen. */
export type Held = {
  show: (change: Change | null) => void;
  release: () => void;
};

type Answer = { warnings?: string[]; house: House };

export type HouseStore = {
  /** What is on screen: the house the server last confirmed, with every unfinished write on top. */
  house: Readonly<Ref<House | null>>;
  rooms: ComputedRef<HouseRoom[]>;
  writing: ComputedRef<boolean>;
  runningEffect: Ref<ActiveAnimation | null>;
  runningPattern: Readonly<Ref<RunningPattern | null>>;
  showPattern: (active: SpatialStatus | null) => void;

  /** True while a write under this key (`light:<id>`, `room:<id>`, `house` or `space`) is unfinished. */
  isWriting: (key: string) => boolean;
  roomBusy: (room: HouseRoom) => boolean;
  lightBusy: (light: HouseLight) => boolean;
  /** The same, but a color drag on the room or the light itself does not count. */
  roomPickerBusy: (room: HouseRoom) => boolean;
  lightPickerBusy: (light: HouseLight) => boolean;
  /** True when a write under this key has to wait for another one. */
  blocked: (key: string) => boolean;

  hold: (key: string, change?: Change | null, by?: "write" | "drag") => Held;
  /** Keeps a finished change on screen over late reports of the steps before it. */
  keepEcho: (key: string, change: Change) => void;
  forgetEchoes: () => void;
  /** Shows a change at once, sends it and takes the answer. False when it was blocked or failed. */
  write: (key: string, change: Change | null, work: () => Promise<Answer>) => Promise<boolean>;
  /** The same for a request that waits for no other write. `failure` is what a person is told when it fails. */
  send: (key: string, change: Change | null, work: () => Promise<Answer>, failure: string) => Promise<boolean>;
  /** Takes the answer to a request, unless the live stream has already shown something newer. */
  accept: (next: House) => void;

  /** Called with each house the server confirms and the one before it, before it is on screen. */
  onConfirmed: (listener: (before: House, after: House) => void) => void;
  /** What the live stream says. */
  feed: {
    house: (next: House) => void;
    patch: (patch: HousePatch) => void;
    animation: (active: ActiveAnimation | null) => void;
    spatial: (active: SpatialStatus | null) => void;
    closed: () => void;
  };
};

type Entry = { key: string; change: Change | null; by: "write" | "drag" };

/** Decides which write may start, and what the page shows until the server has answered. */
export function createHouseStore(ports: HouseStorePorts): HouseStore {
  const house = ref<House | null>(null);
  const runningEffect = ref<ActiveAnimation | null>(null);
  const runningPattern = ref<RunningPattern | null>(null);
  const entries = shallowRef<readonly Entry[]>([]);
  const listeners: Array<(before: House, after: House) => void> = [];
  const echoHold = createEchoHold({ holdMs: ECHO_HOLD_MS, setTimer: ports.setTimer, expired: publish });
  let confirmed: House | null = null;
  /** True while the live stream is up. Its patches can overtake the answer to a write. */
  let streaming = false;

  const rooms = computed(() => house.value?.rooms ?? []);
  const writing = computed(() => entries.value.length > 0);

  function publish(): void {
    if (confirmed === null) {
      house.value = null;
      return;
    }
    house.value = entries.value.reduce((next, { change }) => change?.(next) ?? next, echoHold.apply(confirmed));
  }

  function confirm(next: House): void {
    const before = confirmed;
    confirmed = next;
    if (before !== null) for (const listener of listeners) listener(before, next);
    publish();
  }

  function accept(next: House): void {
    if (!streaming) {
      runningEffect.value = next.activeAnimation ?? null;
      showPattern(next.activeSpatial ?? null);
    }
    if (streaming && confirmed !== null && isOlder(next, confirmed)) publish();
    else confirm(next);
  }

  function showPattern(active: SpatialStatus | null): void {
    runningPattern.value = active === null ? null : { ...active, at: ports.now() };
  }

  function isWriting(key: string): boolean {
    return entries.value.some((entry) => entry.key === key);
  }

  function houseBusy(): boolean {
    return isWriting("space") || isWriting("house");
  }

  function lampsBusy(lightIds: readonly string[]): boolean {
    return entries.value.some(({ key }) => writeReaches(key, lightIds, rooms.value));
  }

  function roomBusy(room: HouseRoom): boolean {
    return houseBusy() || isWriting(`room:${room.id}`) || lampsBusy(room.lightIds);
  }

  function lightBusy(light: HouseLight): boolean {
    return houseBusy() || lampsBusy([light.id]);
  }

  /** A drag starts only when nothing else is writing to its lamps, and holds other writes off until it ends. */
  function ownDrag(key: string): boolean {
    return entries.value.some((entry) => entry.key === key && entry.by === "drag");
  }

  function blocked(key: string): boolean {
    if (isWriting(key)) return true;
    if (key === "space" || key === "house") return writing.value;
    if (key.startsWith("room:")) {
      const room = rooms.value.find((candidate) => candidate.id === key.slice(5));
      return room !== undefined && roomBusy(room);
    }
    if (key.startsWith("light:")) {
      const light = house.value?.lights.find((candidate) => candidate.id === key.slice(6));
      return light !== undefined && lightBusy(light);
    }
    return false;
  }

  function hold(key: string, change: Change | null = null, by: Entry["by"] = "write"): Held {
    const entry: Entry = { key, change, by };
    entries.value = [...entries.value, entry];
    if (change !== null) publish();
    return {
      show(next) {
        entry.change = next;
        publish();
      },
      release() {
        entries.value = entries.value.filter((candidate) => candidate !== entry);
        if (entry.change !== null) publish();
      },
    };
  }

  async function write(key: string, change: Change | null, work: () => Promise<Answer>): Promise<boolean> {
    if (house.value === null || blocked(key)) return false;
    return send(key, change, work, "Could not update the lights");
  }

  async function send(key: string, change: Change | null, work: () => Promise<Answer>, failure: string): Promise<boolean> {
    const held = hold(key, change);
    try {
      const answer = await work();
      if (change !== null) echoHold.keep(key, change);
      held.release();
      accept(answer.house);
      ports.notices.warned(answer.warnings ?? []);
      return true;
    } catch (cause) {
      held.release();
      ports.notices.failed(failure, cause);
      return false;
    }
  }

  return {
    house,
    rooms,
    writing,
    runningEffect,
    runningPattern,
    showPattern,
    isWriting,
    roomBusy,
    lightBusy,
    roomPickerBusy: (room) => roomBusy(room) && !ownDrag(`room:${room.id}`),
    lightPickerBusy: (light) => lightBusy(light) && !ownDrag(`light:${light.id}`),
    blocked,
    hold,
    keepEcho: echoHold.keep,
    forgetEchoes: echoHold.clear,
    write,
    send,
    accept,
    onConfirmed: (listener) => void listeners.push(listener),
    feed: {
      house(next) {
        streaming = true;
        runningEffect.value = next.activeAnimation ?? null;
        showPattern(next.activeSpatial ?? null);
        confirm(next);
      },
      patch(patch) {
        if (confirmed !== null) confirm(mergeHousePatch(confirmed, patch));
      },
      animation(active) {
        runningEffect.value = active;
      },
      spatial: showPattern,
      closed() {
        streaming = false;
      },
    },
  };
}
