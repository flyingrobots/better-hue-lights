import type { AnimationName } from "./command.ts";
import { createEffectEngine, planEffect, type EffectEngine, type StartedEffect } from "./effect-engine.ts";
import { createEntertainment, type ChannelColor, type Entertainment, type EntertainmentStatus, type OpenLink } from "./entertainment.ts";
import type { Floorplan } from "./floorplan.ts";
import type { House } from "./house.ts";
import type { JsonFile } from "./json-file.ts";
import { patternName, type PatternRecipe } from "./spatial-recipes.ts";
import { joinStops, type MotionStop, unique } from "./lamp-restore.ts";
import { overlap, type Lamps } from "./lamp-set.ts";
import { createSignalRunner, planSignal, type Signalled, type SignalRequest, type SignalRunner } from "./signal.ts";
import { createSpatialEngine, type SpatialEngine, type SpatialSession, type SpatialSettings, type SpatialStatus } from "./spatial-engine.ts";

export type LampPorts = {
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  log: (line: string) => void;
  /** A whole number that decides where lightning strikes. */
  seed: () => number;
  openLink: OpenLink;
  floorplan: JsonFile<Floorplan>;
  /** The saved recipes for light patterns. */
  recipes: () => Promise<PatternRecipe[]>;
};

type Engines = { effects: EffectEngine; spatial: SpatialEngine; entertainment: Entertainment; signals: SignalRunner };

/**
 * Decides who may move a lamp: a write somebody asked for, an effect, a light pattern, a stream, or a signal. Everything in this
 * process that changes a lamp goes through it, so that no two of them fight over one.
 */
export type LampOwner = {
  /**
   * Ends whatever moves these lamps, then runs the write. Writes to one lamp run in the order they were asked for, and
   * nothing new starts until they are done. `work` must not call the owner. It returns the bridge's warnings, and gets back
   * those and the ones from the lamps of whatever ended, each once.
   */
  write: (lightIds: Lamps, work: () => Promise<string[]>) => Promise<string[]>;
  /** Ends a light pattern, wherever it is, and takes over from another effect. */
  startEffect: (session: SpatialSession, roomName: string, animation: AnimationName) => Promise<StartedEffect>;
  /** Ends an effect or a stream, wherever it is. */
  startPattern: (session: SpatialSession, settings: SpatialSettings) => Promise<SpatialStatus>;
  startStream: (session: SpatialSession, area: string, colors: readonly ChannelColor[]) => Promise<EntertainmentStatus>;
  /**
   * Blinks lamps to tell somebody something, and answers once they are back. It is the least important thing a lamp can do: it
   * is refused while an effect, a pattern or a stream has one of the lamps, and anything that starts or is written later ends it.
   */
  signal: (session: SpatialSession, request: SignalRequest) => Promise<Signalled>;
  stopSignals: () => Promise<MotionStop>;
  stopEffect: () => Promise<MotionStop>;
  stopPattern: () => Promise<MotionStop>;
  /** Ends the stream, and the pattern it may belong to. */
  stopStream: () => Promise<MotionStop>;
  /** Ends whatever is running, except a stream of its own. */
  stopMotion: () => Promise<MotionStop>;
  effects: Pick<EffectEngine, "finish" | "status" | "onChange">;
  spatial: Pick<SpatialEngine, "stages" | "place" | "status" | "onChange">;
  stream: Pick<Entertainment, "status">;
  /** The house without the signals in it. Whoever shows or stores the house has to use it. */
  steady: SignalRunner["steady"];
};

export function createLampOwner({ effects, spatial, entertainment, signals }: Engines): LampOwner {
  let lastStart: Promise<unknown> = Promise.resolve();
  const sharing = new Map<Promise<unknown>, Lamps>();

  /** Writes and stops run side by side, after every start and every write to the same lamps that was asked for before them. */
  function share<T>(lightIds: Lamps, work: () => Promise<T>): Promise<T> {
    const earlier = [...sharing].filter(([, others]) => overlap(lightIds, others)).map(([done]) => done);
    const result = Promise.all([lastStart, ...earlier]).then(work);
    const settled: Promise<void> = result.then(() => undefined, () => undefined).then(() => void sharing.delete(settled));
    sharing.set(settled, lightIds);
    return result;
  }

  /** A start waits for everything before it. It remembers the light it starts from, which has to include the last write. */
  function alone<T>(work: () => Promise<T>): Promise<T> {
    const result = Promise.all([lastStart, ...sharing.keys()]).then(work);
    lastStart = result.catch(() => undefined);
    return result;
  }

  async function free(lightIds: Lamps): Promise<MotionStop> {
    return joinStops(await signals.cancel(lightIds), await endRuns(lightIds));
  }

  /** Ends the pattern and the effect, and waits for one that is ending already. */
  async function endRuns(lightIds: Lamps): Promise<MotionStop> {
    const pattern = await (lightIds === "all" ? spatial.stop() : spatial.release(lightIds));
    return joinStops(pattern, await (lightIds === "all" ? effects.stop() : effects.release(lightIds)));
  }

  /** What somebody started on these lamps and still wants, in words, or null. */
  function inUse(house: House, lightIds: readonly string[]): string | null {
    const effect = effects.status();
    if (effect !== null && overlap(lightIds, house.rooms.find(({ id }) => id === effect.roomId)?.lightIds ?? [])) return `${effect.animation} is running in ${effect.room}`;
    const pattern = spatial.status();
    if (pattern !== null && overlap(lightIds, pattern.lightIds)) return `${patternName(pattern.shader)} is running in ${pattern.stage}`;
    const stream = entertainment.status();
    return stream !== null && overlap(lightIds, stream.lightIds) ? `${stream.area} is streaming` : null;
  }

  return {
    write: (lightIds, work) => share(lightIds, async () => {
      const { warnings } = await free(lightIds);
      return unique([...warnings, ...(await work())]);
    }),
    startEffect: (session, roomName, animation) => alone(async () => {
      // A request that cannot work ends nothing.
      const { room } = planEffect(await session.snapshot(), roomName, animation);
      await signals.cancel(room.lightIds);
      await spatial.stop();
      return effects.start(session, await session.refreshLights(), roomName, animation);
    }),
    startPattern: (session, settings) => alone(() => spatial.start(session, settings)),
    startStream: (session, area, colors) => alone(async () => {
      await spatial.stop();
      return entertainment.start(session, area, colors);
    }),
    signal: async (session, request) => {
      const house = await session.snapshot();
      const lightIds = planSignal(house, request).lights.map(({ id }) => id);
      const { result } = await share(lightIds, async () => {
        const reason = inUse(house, lightIds);
        if (reason !== null) throw new Error(`${reason}, and a signal does not interrupt it`);
        await endRuns(lightIds);
        // Wrapped, so that a write does not have to wait for the signal it is about to end.
        return { result: signals.signal(session, house, request) };
      });
      return result;
    },
    stopSignals: () => share([], () => signals.cancel("all")),
    stopEffect: () => share([], effects.stop),
    stopPattern: () => share([], spatial.stop),
    stopStream: () => share([], async () => {
      // In this order, because a pattern whose stream ends first takes its lamps for another app's and does not put them back.
      let plain: MotionStop = { status: "idle", warnings: [] };
      const pattern = await spatial.stop().finally(async () => {
        plain = { ...(await entertainment.stop()), warnings: [] };
      });
      return joinStops(pattern, plain);
    }),
    stopMotion: () => share([], () => free("all")),
    effects,
    spatial,
    stream: entertainment,
    steady: signals.steady,
  };
}

/** One set of engines that know about each other, and their owner. */
export function wireLamps({ floorplan, recipes, openLink, seed, ...ports }: LampPorts): Engines & { owner: LampOwner } {
  const effects = createEffectEngine(ports);
  const signals = createSignalRunner(ports);
  const entertainment = createEntertainment({
    ...ports,
    openLink,
    freeLamps: async ({ lightIds }) => {
      await signals.cancel(lightIds);
      await effects.release(lightIds);
    },
  });
  const spatial = createSpatialEngine({
    ...ports,
    entertainment,
    floorplan,
    recipes,
    seed,
    endOthers: async () => {
      await signals.cancel("all");
      await effects.stop();
    },
  });
  const engines = { effects, entertainment, spatial, signals };
  return { ...engines, owner: createLampOwner(engines) };
}
