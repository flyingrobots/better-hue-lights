import { lightWriteBody, planAnimation } from "./animate.ts";
import type { AnimationName, Command } from "./command.ts";
import { interpretCommand } from "./command.ts";
import { resolveRoom, resolveScene, type House, type HouseLight, type HouseRoom } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import { restoreBody } from "./light-write.ts";

const RESTORE_FADE_MS = 500;

export type AnimationHandle = {
  room: HouseRoom;
  animation: AnimationName;
  /** The lamps as they were before this effect, and before any it took over from. */
  before: HouseLight[];
  /** True once it is stopped or finished, while its lamps are still being put back. */
  ending: boolean;
  stop: () => void;
  /** Resolves once its lamps are back, also when it failed. */
  done: Promise<void>;
  /** Hears why it failed. Until somebody waits for the effect, that goes to the log. */
  onFailure: (error: unknown) => void;
};

export type ActiveAnimation = { roomId: string; room: string; animation: AnimationName };

let active: AnimationHandle | null = null;
const listeners = new Set<() => void>();

/** The effect this process is running, or null. An effect started by another process, such as the MCP server, is not known here. */
export function activeAnimation(): ActiveAnimation | null {
  if (active === null || active.ending) return null;
  return { roomId: active.room.id, room: active.room.name, animation: active.animation };
}

/** Calls back when an effect starts, is stopped, or finishes by itself. */
export function onAnimationChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(): void {
  for (const listener of listeners) listener();
}

export async function executeCommand(session: HueSession, text: string): Promise<unknown> {
  const house = await session.snapshot();
  const command = interpretCommand(text, house);
  return executeParsed(session, house, command);
}

export async function executeParsed(session: HueSession, house: House, command: Command): Promise<unknown> {
  switch (command.kind) {
    case "describe_house":
      return house;
    case "set_room":
      return setRoom(session, house, command.room, command.on, command.brightness);
    case "recall_scene":
      return recallScene(session, house, command.scene, command.room);
    case "animate_room":
      return startAnimation(session, house, command.room, command.animation);
    case "stop_animation":
      return endAnimation();
    default: {
      const exhaustive: never = command;
      throw new Error(`unknown command ${String(exhaustive)}`);
    }
  }
}

export async function setRoom(
  session: HueSession,
  house: House,
  roomName: string,
  on: boolean | undefined,
  brightness: number | undefined,
): Promise<{ room: string; on: boolean | null; brightness: number | null }> {
  const room = resolveRoom(roomName, house);
  if (room.groupedLightId === null) throw new Error(`room ${room.name} has no grouped light`);
  const body: Record<string, unknown> = { dynamics: { duration: 400 } };
  if (on !== undefined) body.on = { on };
  if (brightness !== undefined) {
    body.on = { on: true };
    body.dimming = { brightness };
  }
  await stopRoomAnimation(room);
  await session.request({
    method: "PUT",
    path: `/clip/v2/resource/grouped_light/${room.groupedLightId}`,
    body: JSON.stringify(body),
  });
  return { room: room.name, on: on ?? (brightness === undefined ? null : true), brightness: brightness ?? null };
}

export async function recallScene(
  session: HueSession,
  house: House,
  sceneName: string,
  roomName: string,
): Promise<{ scene: string; room: string }> {
  const room = resolveRoom(roomName, house);
  const scene = resolveScene(sceneName, house, room);
  await stopRoomAnimation(room);
  await session.request({
    method: "PUT",
    path: `/clip/v2/resource/scene/${scene.id}`,
    body: JSON.stringify({ recall: { action: "active" } }),
  });
  return { scene: scene.name, room: room.name };
}

export function startAnimation(
  session: HueSession,
  house: House,
  roomName: string,
  animation: AnimationName,
): { room: string; animation: AnimationName; status: "started" } {
  const room = resolveRoom(roomName, house);
  const lights = house.lights.filter((light) => room.lightIds.includes(light.id));
  const steps = planAnimation(animation, lights, 24);
  const previous = active;
  previous?.stop();
  let wake = (): void => undefined;
  const woken = new Promise<void>((resolve) => {
    wake = resolve;
  });
  const handle: AnimationHandle = {
    room,
    animation,
    // The house already shows what the previous effect did to these lamps, so take its record of them instead.
    before: lights.map((light) => previous?.before.find((lamp) => lamp.id === light.id) ?? snapshotLight(light)),
    ending: false,
    stop: () => {
      handle.ending = true;
      wake();
    },
    done: Promise.resolve(),
    onFailure: (error) => console.error(`effect ${animation} ended: ${error instanceof Error ? error.message : String(error)}`),
  };
  // It never rejects: nobody waits for most effects, and Node exits on a rejection nobody handles.
  handle.done = (async () => {
    // Its last writes put lamps back, and would otherwise land on top of the first steps here.
    await previous?.done;
    try {
      for (const step of steps) {
        if (handle.ending) break;
        await Promise.all(step.map((write) => session.request({
          method: "PUT",
          path: `/clip/v2/resource/light/${write.lightId}`,
          body: lightWriteBody(write),
        })));
        if (!handle.ending) await Promise.race([woken, new Promise((resolve) => setTimeout(resolve, 900))]);
      }
    } finally {
      const finished = !handle.ending;
      handle.ending = true;
      if (finished) announce();
      try {
        await restoreLights(session, handle.before);
      } finally {
        if (active === handle) active = null;
      }
    }
  })().catch((error: unknown) => handle.onFailure(error));
  active = handle;
  announce();
  return { room: room.name, animation, status: "started" };
}

/** Tells the running effect to end, without waiting for its lamps. */
export function stopAnimation(): { status: "stopped" | "idle" } {
  if (active === null) return { status: "idle" };
  active.stop();
  announce();
  return { status: "stopped" };
}

/**
 * Ends an effect that is running on any of this room's lamps, which may have been started from a zone, and waits for
 * its last writes, so they cannot land on top of what comes next.
 */
export async function stopRoomAnimation(room: Pick<HouseRoom, "lightIds"> | undefined): Promise<void> {
  const running = active;
  if (running === null || room === undefined || !running.room.lightIds.some((id) => room.lightIds.includes(id))) return;
  stopAnimation();
  await running.done;
}

/** Ends the running effect, whichever room it is in, and waits for its last writes. */
export async function endAnimation(): Promise<{ status: "stopped" | "idle" }> {
  const running = active;
  if (running === null) return { status: "idle" };
  if (!running.ending) stopAnimation();
  await running.done;
  return { status: "stopped" };
}

/** Waits for the running effect to end by itself or be stopped, and for its lamps. Rejects with what cut it short. */
export async function finishAnimation(): Promise<void> {
  const running = active;
  if (running === null) return;
  const failures: unknown[] = [];
  running.onFailure = (error) => failures.push(error);
  await running.done;
  if (failures.length > 0) throw failures[0];
}

function snapshotLight(light: HouseLight): HouseLight {
  return { ...light };
}

async function restoreLights(session: HueSession, lights: HouseLight[]): Promise<void> {
  await Promise.all(lights.map((light) => session.request({
    method: "PUT",
    path: `/clip/v2/resource/light/${light.id}`,
    body: restoreBody(light, RESTORE_FADE_MS),
  })));
}
