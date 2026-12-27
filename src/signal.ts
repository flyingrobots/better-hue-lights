import { z } from "zod";
import { clipWarnings } from "./clip-result.ts";
import { resolveLamps, type House, type HouseLight } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import { messageOf, restoreLamps, unique, type MotionStop } from "./lamp-restore.ts";
import { overlap, type Lamps } from "./lamp-set.ts";

/** The colors by name, as CIE xy. Red, green and blue are corners of what a Hue lamp can show. */
const COLORS = {
  amber: { x: 0.56, y: 0.41 },
  green: { x: 0.17, y: 0.7 },
  red: { x: 0.6915, y: 0.3083 },
  blue: { x: 0.1532, y: 0.0475 },
} as const;
export const SIGNAL_COLORS = ["amber", "green", "red", "blue"] as const satisfies ReadonlyArray<keyof typeof COLORS>;

/** How long a lamp takes to get to a level, and how long until the next one. Neither style comes near three flashes a second. */
const STYLES = {
  breathe: { fadeMs: 500, holdMs: 500 },
  pulse: { fadeMs: 100, holdMs: 400 },
} as const;
export const SIGNAL_STYLES = ["breathe", "pulse"] as const satisfies ReadonlyArray<keyof typeof STYLES>;

export const MAX_PULSES = 4;
const HIGH = 80;
const LOW = 10;
const RESTORE_FADE_MS = 400;
/** Enough for a busy moment. Beyond it a script has gone wrong, and the lamps would blink for a minute. */
const MAX_SIGNALS = 8;

const unit = z.number().min(0).max(1);

export const signalSchema = z.object({
  /** A light, a room or a zone, by id or by name. */
  target: z.string().trim().min(1),
  color: z.union([z.enum(SIGNAL_COLORS), z.object({ x: unit, y: unit })]).default("amber"),
  pulses: z.number().int().min(1).max(MAX_PULSES).default(2),
  style: z.enum(SIGNAL_STYLES).default("breathe"),
});

export type SignalRequest = z.input<typeof signalSchema>;

export type Signalled = {
  /** The name of the light or the room. */
  target: string;
  /** The names of the lamps that signaled. */
  lamps: string[];
  /** `cancelled` when something else needed the lamps first. */
  status: "done" | "cancelled";
  warnings: string[];
};

export type SignalPorts = { setTimer: (run: () => void, ms: number) => () => void };

type SignalSession = Pick<HueSession, "request" | "refreshLights">;

export type SignalRunner = {
  /** Answers once the lamps are back. Signals on the same lamp take turns, and all of them go back to the light from before the first. */
  signal: (session: SignalSession, house: House, request: SignalRequest) => Promise<Signalled>;
  /**
   * Ends every signal on these lamps, also one that is waiting its turn, and gives the lamps their own light back. Once this is
   * over, nothing more is written, so what the caller writes next stays.
   */
  cancel: (lightIds: Lamps) => Promise<MotionStop>;
  /** The house with each signaling lamp as it was before, so that nobody takes a notification for the light of the room. */
  steady: (house: House) => House;
};

type SignalPlan = {
  target: string;
  lights: HouseLight[];
  color: { x: number; y: number };
  levels: number[];
  style: { fadeMs: number; holdMs: number };
};

type Outcome = Pick<Signalled, "status" | "warnings"> & { failure: string | null };

type Run = {
  lightIds: string[];
  /** The lamps before this signal and any it waited for. Null until its turn comes. */
  before: HouseLight[] | null;
  ending: boolean;
  end: () => void;
  /** Resolves when `end` is called. */
  ended: Promise<void>;
  /** Resolves once the lamps are back. It never rejects. */
  done: Promise<Outcome>;
};

const CANCELLED: Outcome = { status: "cancelled", warnings: [], failure: null };

/** What a signal would do. Throws when there is no lamp that could show it. */
export function planSignal(house: House, request: SignalRequest): SignalPlan {
  const { target: query, color, pulses, style } = signalSchema.parse(request);
  const target = resolveLamps(query, house);
  const lights = target.lights.filter((light) => light.dimmable && light.reachable !== false);
  const [only] = target.lights;
  if (lights.length === 0 && target.kind === "light" && only !== undefined) {
    throw new Error(only.dimmable ? `${only.name} is not answering` : `${only.name} cannot dim, and a signal does not switch it on and off`);
  }
  if (lights.length === 0) throw new Error(`no lamp in ${target.name} can signal`);
  return {
    target: target.name,
    lights,
    color: typeof color === "string" ? COLORS[color] : color,
    levels: Array.from({ length: pulses }, () => [HIGH, LOW]).flat(),
    style: STYLES[style],
  };
}

export function createSignalRunner(ports: SignalPorts): SignalRunner {
  /** Running and waiting, in the order they were asked for. */
  const runs = new Set<Run>();

  async function play(session: SignalSession, plan: SignalPlan, run: Run, earlier: readonly Run[]): Promise<Outcome> {
    await Promise.race([Promise.all(earlier.map(({ done }) => done)), run.ended]);
    if (run.ending) return CANCELLED;
    const { lights } = await session.refreshLights();
    if (run.ending) return CANCELLED;
    // A lamp that an earlier signal could not put back still shows that signal, so its record counts for more than the lamp.
    const known = earlier.flatMap(({ before }) => before ?? []);
    const before = lights.filter(({ id }) => run.lightIds.includes(id)).map((light) => known.find(({ id }) => id === light.id) ?? light);
    run.before = before;

    const problems: string[] = [];
    let failure: string | null = null;
    for (const level of plan.levels) {
      if (run.ending || failure !== null) break;
      // Every write is over before the lamps are put back, or a slow one would land on top of that.
      const answers = await Promise.allSettled(before.map((light) => session.request({ method: "PUT", path: `/clip/v2/resource/light/${light.id}`, body: levelBody(light, level, plan) })));
      for (const answer of answers) {
        if (answer.status === "fulfilled") problems.push(...clipWarnings(answer.value));
        else failure ??= messageOf(answer.reason);
      }
      if (failure === null) await pause(run, plan.style.holdMs);
    }
    const status = run.ending ? "cancelled" : "done";
    const warnings = unique([...problems, ...(await restoreLamps(session, before, RESTORE_FADE_MS))]);
    if (!run.ending) {
      await pause(run, RESTORE_FADE_MS);
      // The cached house still has the signal in it. If this fails, the bridge's own events bring it up to date.
      await session.refreshLights().catch(() => undefined);
    }
    return { status, warnings, failure };
  }

  /** Waits this long, or until the signal is cancelled. */
  function pause(run: Run, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const cancel = ports.setTimer(resolve, ms);
      void run.ended.then(() => {
        cancel();
        resolve();
      });
    });
  }

  return {
    signal: async (session, house, request) => {
      const plan = planSignal(house, request);
      if (runs.size >= MAX_SIGNALS) throw new Error("too many signals are waiting; try again in a few seconds");
      const lightIds = plan.lights.map(({ id }) => id);
      const earlier = [...runs].filter((other) => overlap(lightIds, other.lightIds));
      const { promise: ended, resolve } = Promise.withResolvers<void>();
      const run: Run = {
        lightIds,
        before: null,
        ending: false,
        end: () => {
          run.ending = true;
          resolve();
        },
        ended,
        done: Promise.resolve(CANCELLED),
      };
      runs.add(run);
      run.done = play(session, plan, run, earlier)
        .catch((error: unknown): Outcome => ({ status: "done", warnings: [], failure: messageOf(error) }))
        .finally(() => runs.delete(run));
      const { status, warnings, failure } = await run.done;
      if (failure !== null) throw new Error(unique([failure, ...warnings]).join("; "));
      return { target: plan.target, lamps: plan.lights.map(({ name }) => name), status, warnings };
    },

    cancel: async (lightIds) => {
      const hit = [...runs].filter((run) => overlap(lightIds, run.lightIds));
      for (const run of hit) run.end();
      const outcomes = await Promise.all(hit.map(({ done }) => done));
      return { status: hit.length > 0 ? "stopped" : "idle", warnings: unique(outcomes.flatMap(({ warnings }) => warnings)) };
    },

    steady: (house) => {
      const known = new Map([...runs].flatMap(({ before }) => before ?? []).map((light) => [light.id, light]));
      if (known.size === 0) return house;
      return {
        ...house,
        lights: house.lights.map((light) => {
          const was = known.get(light.id);
          return was === undefined ? light : { ...light, on: was.on, brightness: was.brightness, xy: was.xy, mirek: was.mirek, activeEffect: was.activeEffect };
        }),
      };
    },
  };
}

function levelBody(light: HouseLight, brightness: number, { color, style }: SignalPlan): string {
  return JSON.stringify({
    on: { on: true },
    dimming: { brightness },
    ...(light.color ? { color: { xy: color } } : {}),
    dynamics: { duration: style.fadeMs },
  });
}
