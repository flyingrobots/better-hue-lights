import type { AnimationName } from "./command.ts";
import { createEffectEngine, planEffect, type EffectEngine, type EffectStop, type StartedEffect } from "./effect-engine.ts";
import { createEntertainment, type ChannelColor, type Entertainment, type EntertainmentStatus, type OpenLink } from "./entertainment.ts";
import type { Floorplan } from "./floorplan.ts";
import type { JsonFile } from "./json-file.ts";
import { createSpatialEngine, type SpatialEngine, type SpatialSession, type SpatialSettings, type SpatialStatus, type SpatialStop } from "./spatial-engine.ts";

export type LampPorts = {
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  log: (line: string) => void;
  /** A whole number that decides where lightning strikes. */
  seed: () => number;
  openLink: OpenLink;
  floorplan: JsonFile<Floorplan>;
};

type Lamps = readonly string[] | "all";

type Engines = { effects: EffectEngine; spatial: SpatialEngine; entertainment: Entertainment };

/**
 * Decides who may move a lamp: a write somebody asked for, an effect, a light pattern, or a stream. Everything in this
 * process that changes a lamp goes through it, so that no two of them fight over one.
 */
export type LampOwner = {
  /**
   * Ends whatever moves these lamps, then runs the write. Writes to one lamp run in the order they were asked for, and
   * nothing new starts until they are done. `work` must not call the owner.
   */
  write: <T>(lightIds: Lamps, work: () => Promise<T>) => Promise<T>;
  /** Ends a light pattern, wherever it is, and takes over from another effect. */
  startEffect: (session: SpatialSession, roomName: string, animation: AnimationName) => Promise<StartedEffect>;
  /** Ends an effect or a stream, wherever it is. */
  startPattern: (session: SpatialSession, settings: SpatialSettings) => Promise<SpatialStatus>;
  startStream: (session: SpatialSession, area: string, colors: readonly ChannelColor[]) => Promise<EntertainmentStatus>;
  stopEffect: () => Promise<EffectStop>;
  stopPattern: () => Promise<SpatialStop>;
  /** Ends the stream, and the pattern it may belong to. */
  stopStream: () => Promise<EffectStop>;
  /** Ends the effect or the pattern, whichever is running. */
  stopMotion: () => Promise<EffectStop>;
  effects: Pick<EffectEngine, "finish" | "status" | "onChange">;
  spatial: Pick<SpatialEngine, "stages" | "place" | "status" | "onChange">;
  stream: Pick<Entertainment, "status">;
};

export function createLampOwner({ effects, spatial, entertainment }: Engines): LampOwner {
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

  async function free(lightIds: Lamps): Promise<void> {
    await (lightIds === "all" ? spatial.stop() : spatial.release(lightIds));
    await (lightIds === "all" ? effects.stop() : effects.release(lightIds));
  }

  return {
    write: (lightIds, work) => share(lightIds, async () => {
      await free(lightIds);
      return work();
    }),
    startEffect: (session, roomName, animation) => alone(async () => {
      // A request that cannot work ends nothing.
      planEffect(await session.snapshot(), roomName, animation);
      await spatial.stop();
      return effects.start(session, await session.refreshLights(), roomName, animation);
    }),
    startPattern: (session, settings) => alone(() => spatial.start(session, settings)),
    startStream: (session, area, colors) => alone(async () => {
      await spatial.stop();
      return entertainment.start(session, area, colors);
    }),
    stopEffect: () => share([], effects.stop),
    stopPattern: () => share([], spatial.stop),
    stopStream: () => share([], async () => {
      // In this order, because a pattern whose stream ends first takes its lamps for another app's and does not put them back.
      let plain: EffectStop = { status: "idle" };
      const pattern = await spatial.stop().finally(async () => {
        plain = await entertainment.stop();
      });
      return { status: pattern.status === "stopped" ? pattern.status : plain.status };
    }),
    stopMotion: () => share([], async () => {
      const pattern = await spatial.stop();
      const effect = await effects.stop();
      return { status: pattern.status === "stopped" ? pattern.status : effect.status };
    }),
    effects,
    spatial,
    stream: entertainment,
  };
}

function overlap(some: Lamps, others: Lamps): boolean {
  if (some === "all") return others.length > 0;
  return others === "all" ? some.length > 0 : some.some((id) => others.includes(id));
}

/** One set of engines that know about each other, and their owner. */
export function wireLamps({ floorplan, openLink, seed, ...ports }: LampPorts): Engines & { owner: LampOwner } {
  const effects = createEffectEngine(ports);
  const entertainment = createEntertainment({ ...ports, openLink, freeLamps: async ({ lightIds }) => void (await effects.release(lightIds)) });
  const spatial = createSpatialEngine({ ...ports, entertainment, floorplan, seed, endAnimation: effects.stop });
  return { effects, entertainment, spatial, owner: createLampOwner({ effects, spatial, entertainment }) };
}
