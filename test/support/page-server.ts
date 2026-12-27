import type { ActiveAnimation, House, HouseLight, HousePatch, HouseScene, SpatialSettings, SpatialStatus, WriteResult } from "../../web/src/lib/api.ts";
import { createHouseControl, type HouseApi, type HouseControl } from "../../web/src/lib/house-control.ts";
import { patchLight, patchRoomColor, patchRoomEffect, patchRoomRestore, type LightPatch } from "../../web/src/lib/optimistic-house.ts";
import type { RoomRestoreMap } from "../../web/src/lib/room-power.ts";
import { createClock, type ManualClock } from "./clock.ts";

function lamp(id: string): HouseLight {
  return { id, name: id, roomName: null, on: true, brightness: 70, color: true, xy: { x: 0.4, y: 0.4 }, mirek: null, mirekMin: 153, mirekMax: 500, dimmable: true, capabilities: "color", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true };
}

function scene(id: string, roomId: string): HouseScene {
  return { id, name: id, roomId, roomName: null, colors: [], allocation: [], brightness: 50, mirek: null, active: false, hasPalette: true, dynamic: false };
}

/** A kitchen and a bath, and a zone that takes one lamp from each. */
export function pageHouse(): House {
  const room = (id: string, kind: "room" | "zone", lightIds: string[]) => ({ id, kind, name: id, groupedLightId: `group-${id}`, lightIds });
  return {
    revision: 1,
    activeAnimation: null,
    activeSpatial: null,
    rooms: [room("kitchen", "room", ["sink", "table"]), room("bath", "room", ["mirror", "tub"]), room("downstairs", "zone", ["table", "mirror"])],
    lights: ["sink", "table", "mirror", "tub"].map(lamp),
    scenes: [scene("relax", "kitchen"), scene("read", "kitchen"), scene("soak", "bath")],
  };
}

/** One request the page has sent. The test decides when the server gets to it and when the page hears back. */
export type PageRequest = {
  call: string;
  /** The server does it. */
  arrive: () => void;
  /** The page gets the answer. A request that has not arrived yet arrives first. */
  answer: (warnings?: string[]) => void;
  refuse: (message: string) => void;
};

export type PageRig = {
  control: HouseControl;
  clock: ManualClock;
  /** Every request, oldest first. */
  requests: PageRequest[];
  /** The requests that have no answer yet. */
  open: () => PageRequest[];
  /** What the server holds now. */
  server: () => House;
  /** Messages the server has sent and the page has not read yet. */
  messages: Array<() => void>;
  /** Connects the live stream, which starts with the whole house. */
  connect: () => void;
  disconnect: () => void;
  /** What a person was told. */
  told: string[];
  memory: () => RoomRestoreMap;
  settle: () => Promise<void>;
};

/** The page's logic on a made-up server that answers only when it is told to. */
export function createPageRig(): PageRig {
  const clock = createClock();
  const requests: PageRequest[] = [];
  const waiting = new Set<PageRequest>();
  const messages: Array<() => void> = [];
  const told: string[] = [];
  let server = pageHouse();
  let before: HouseLight[] = [];
  let remembered: RoomRestoreMap = {};
  let connected = false;

  function change(next: House): void {
    const was = server;
    server = { ...next, revision: (was.revision ?? 0) + 1 };
    if (!connected) return;
    const patch: HousePatch = {
      revision: server.revision ?? 0,
      lights: server.lights.filter((light, index) => light !== was.lights[index]),
      scenes: server.scenes.filter((entry, index) => entry !== was.scenes[index]).map(({ id, active, dynamic }) => ({ id, active, dynamic })),
    };
    const effect = server.activeAnimation ?? null;
    messages.push(() => control.store.feed.patch(patch));
    if (effect !== (was.activeAnimation ?? null)) messages.push(() => control.store.feed.animation(effect));
  }

  function send<T>(call: string, act: () => void, read: (warnings: string[]) => T): Promise<T> {
    return new Promise((resolve, reject) => {
      let arrived = false;
      let result: ((warnings: string[]) => T) | null = null;
      const request: PageRequest = {
        call,
        arrive() {
          if (arrived) return;
          arrived = true;
          act();
          // What the answer says is fixed now, however late the page gets it.
          const house = server;
          result = (warnings) => {
            const now = server;
            server = house;
            const value = read(warnings);
            server = now;
            return value;
          };
        },
        answer(warnings = []) {
          request.arrive();
          waiting.delete(request);
          if (result !== null) resolve(result(warnings));
        },
        refuse(message) {
          waiting.delete(request);
          reject(new Error(message));
        },
      };
      requests.push(request);
      waiting.add(request);
    });
  }

  const written = (warnings: string[]): WriteResult => ({ ok: true, warnings, house: server });
  /** Any write ends the effect in its room first, as the real server does. */
  function endEffect(lightIds?: readonly string[]): void {
    const effect = server.activeAnimation;
    if (effect === null || effect === undefined) return;
    const reach = server.rooms.find((room) => room.id === effect.roomId)?.lightIds ?? [];
    if (lightIds !== undefined && !reach.some((id) => lightIds.includes(id))) return;
    change({ ...patchRoomRestore(server, before), activeAnimation: null });
  }
  const lasting = (durationMs: number | undefined): string => (durationMs === undefined ? "" : ` in ${durationMs} ms`);
  const lampsOf = (roomId: string | null | undefined): string[] => server.rooms.find((room) => room.id === roomId)?.lightIds ?? [];

  const api: HouseApi = {
    putLight: (id, patch: LightPatch) =>
      send(`light ${id}`, () => {
        endEffect([id]);
        change(patchLight(server, id, patch));
      }, written),
    putRoom: (id, patch: LightPatch) =>
      send(`room ${id}`, () => {
        endEffect(lampsOf(id));
        change(patchRoomColor(server, id, patch));
      }, written),
    setRoomEffect: (id, effect) =>
      send(`room ${id} effect ${effect}`, () => {
        endEffect(lampsOf(id));
        change(patchRoomEffect(server, id, effect));
      }, written),
    restoreRoom: (id, lights, durationMs) => send(`restore ${id}${lasting(durationMs)}`, () => change(patchRoomRestore(server, lights)), written),
    recallScene: (id, dynamic = false, durationMs) =>
      send(`scene ${id}${dynamic ? " moving" : ""}${lasting(durationMs)}`, () => {
        const roomId = server.scenes.find((entry) => entry.id === id)?.roomId;
        endEffect(lampsOf(roomId));
        const lit = patchRoomColor(server, roomId ?? "", { on: true, brightness: 33 });
        change({ ...lit, scenes: lit.scenes.map((entry) => (entry.roomId === roomId ? { ...entry, active: entry.id === id, dynamic: dynamic && entry.id === id } : entry)) });
      }, written),
    applySpace: (id) =>
      send(`space ${id}`, () => {
        endEffect();
        change({ ...server, lights: server.lights.map((light) => ({ ...light, on: false })) });
      }, written),
    undoSpace: () =>
      send("undo", () => {
        endEffect();
        change({ ...server, lights: pageHouse().lights });
      }, written),
    runCommand: (text) => send(`command ${text}`, () => change({ ...server, lights: server.lights.map((light) => ({ ...light, brightness: 11 })) }), written),
    startAnimation: (room, animation) =>
      send(`start ${animation}`, () => {
        endEffect();
        before = server.lights.filter((light) => lampsOf(room).includes(light.id));
        change({ ...patchRoomColor(server, room, { on: true, brightness: 5 }), activeAnimation: { roomId: room, room, animation } });
      }, (): ActiveAnimation | null => server.activeAnimation ?? null),
    stopAnimation: () => send("stop effect", () => endEffect(), written),
    startSpatial: ({ stage, ...settings }: SpatialSettings) =>
      send("start pattern", () => undefined, (): SpatialStatus => ({ ...settings, stageId: stage, stage, mode: "writes", seed: 1, time: 0, lightIds: ["table", "mirror"] })),
    stopSpatial: () => send("stop pattern", () => change({ ...server }), written),
  };

  const control = createHouseControl(
    api,
    { read: () => remembered, save: (rooms) => void (remembered = rooms) },
    {
      now: clock.now,
      setTimer: clock.setTimer,
      notices: {
        failed: (title, cause) => void told.push(`${title}: ${cause instanceof Error ? cause.message : String(cause)}`),
        warned: (warnings) => void told.push(...warnings),
      },
    },
  );
  control.store.accept(server);

  return {
    control,
    clock,
    requests,
    open: () => [...waiting],
    server: () => server,
    messages,
    connect() {
      connected = true;
      const whole = server;
      messages.push(() => control.store.feed.house(whole));
    },
    disconnect() {
      connected = false;
      messages.length = 0;
      control.store.feed.closed();
    },
    told,
    memory: () => remembered,
    settle: () => clock.advance(0),
  };
}
