import { lightWriteBody, planAnimation, type LightWrite } from "./animate.ts";
import type { AnimationName } from "./command.ts";
import { resolveRoom, type House, type HouseLight, type HouseRoom } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import { restoreBody } from "./light-write.ts";

const STEPS = 24;
const STEP_MS = 900;
const RESTORE_FADE_MS = 500;

export type ActiveAnimation = { roomId: string; room: string; animation: AnimationName };

export type StartedEffect = { room: string; animation: AnimationName; status: "started" };

export type EffectStop = { status: "stopped" | "idle" };

export type EffectPorts = {
  setTimer: (run: () => void, ms: number) => () => void;
  log: (line: string) => void;
};

export type EffectEngine = {
  /**
   * Starts once the lamps of an effect it takes over from are back. Refuses, and changes nothing, when the room cannot run
   * this effect.
   */
  start: (session: Pick<HueSession, "request">, house: House, roomName: string, animation: AnimationName) => Promise<StartedEffect>;
  /** Ends the effect and waits for its lamps, so that its last writes cannot land on top of what comes next. */
  stop: () => Promise<EffectStop>;
  /** Stops the effect if it uses any of these lights. It may have been started from a zone that shares one. */
  release: (lightIds: readonly string[]) => Promise<EffectStop>;
  /** Waits for the effect to end by itself or be stopped, and for its lamps. Rejects with what cut it short. */
  finish: () => Promise<void>;
  /** The running effect, or null. One that another process started, such as the MCP server, is not known here. */
  status: () => ActiveAnimation | null;
  /** Calls back when an effect starts, is stopped, or finishes by itself. */
  onChange: (listener: () => void) => () => void;
};

type EffectPlan = { room: HouseRoom; lights: HouseLight[]; steps: LightWrite[][] };

type Running = {
  room: HouseRoom;
  animation: AnimationName;
  /** The lamps as they were before this effect, and before any it took over from. */
  before: HouseLight[];
  /** True once it is stopped or finished, while its lamps are still being put back. */
  ending: boolean;
  /** Cuts the pause between two steps short. */
  wake: () => void;
  /** Somebody waits for it and hears why it failed, so the log does not have to. */
  awaited: boolean;
  /** Resolves once its lamps are back, with what went wrong or null. It never rejects, because nobody waits for most effects. */
  done: Promise<string | null>;
};

/** What an effect would do. Throws when the room does not exist or has no lamps. */
export function planEffect(house: House, roomName: string, animation: AnimationName): EffectPlan {
  const room = resolveRoom(roomName, house);
  const lights = house.lights.filter((light) => room.lightIds.includes(light.id));
  return { room, lights, steps: planAnimation(animation, lights, STEPS) };
}

/** Runs one room effect at a time. */
export function createEffectEngine(ports: EffectPorts): EffectEngine {
  let running: Running | null = null;
  const listeners = new Set<() => void>();

  function announce(): void {
    for (const listener of listeners) listener();
  }

  async function start(session: Pick<HueSession, "request">, house: House, roomName: string, animation: AnimationName): Promise<StartedEffect> {
    const { room, lights, steps } = planEffect(house, roomName, animation);
    // The house already shows what a previous effect did to these lamps, so take its record of them instead.
    const known: HouseLight[] = [];
    while (running !== null) {
      known.push(...running.before);
      end(running);
      await running.done;
    }
    const run: Running = {
      room,
      animation,
      before: lights.map((light) => known.find(({ id }) => id === light.id) ?? light),
      ending: false,
      wake: () => undefined,
      awaited: false,
      done: Promise.resolve(null),
    };
    running = run;
    run.done = play(session, run, steps);
    announce();
    return { room: room.name, animation, status: "started" };
  }

  async function play(session: Pick<HueSession, "request">, run: Running, steps: readonly LightWrite[][]): Promise<string | null> {
    let problem: string | null = null;
    try {
      for (const step of steps) {
        if (run.ending) break;
        await Promise.all(step.map((write) => session.request({ method: "PUT", path: `/clip/v2/resource/light/${write.lightId}`, body: lightWriteBody(write) })));
        if (!run.ending) await pause(run);
      }
    } catch (error) {
      problem = messageOf(error);
    }
    if (!run.ending) {
      run.ending = true;
      announce();
    }
    try {
      await Promise.all(run.before.map((light) => session.request({ method: "PUT", path: `/clip/v2/resource/light/${light.id}`, body: restoreBody(light, RESTORE_FADE_MS) })));
    } catch (error) {
      problem ??= messageOf(error);
    }
    running = null;
    if (problem !== null && !run.awaited) ports.log(`effect ${run.animation} ended: ${problem}`);
    return problem;
  }

  function pause(run: Running): Promise<void> {
    return new Promise((resolve) => {
      const cancel = ports.setTimer(resolve, STEP_MS);
      run.wake = () => {
        cancel();
        resolve();
      };
    });
  }

  function end(run: Running): void {
    run.ending = true;
    run.wake();
  }

  async function stop(): Promise<EffectStop> {
    const run = running;
    if (run === null) return { status: "idle" };
    if (!run.ending) {
      end(run);
      announce();
    }
    await run.done;
    return { status: "stopped" };
  }

  return {
    start,
    stop,
    release: async (lightIds) => (running?.room.lightIds.some((id) => lightIds.includes(id)) === true ? stop() : { status: "idle" }),
    finish: async () => {
      const run = running;
      if (run === null) return;
      run.awaited = true;
      const problem = await run.done;
      if (problem !== null) throw new Error(problem);
    },
    status: () => (running === null || running.ending ? null : { roomId: running.room.id, room: running.room.name, animation: running.animation }),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
