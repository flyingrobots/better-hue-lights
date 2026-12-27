import { z } from "zod";
import type { AnimationName } from "./command.ts";
import type { RoomSet, ScenePlayed } from "./control.ts";
import type { StartedEffect } from "./effect-engine.ts";
import { joinStops, type MotionStop } from "./lamp-restore.ts";
import type { Signalled, SignalRequest } from "./signal.ts";
import type { Space } from "./space-mode.ts";
import type { SpatialSettings, SpatialStatus } from "./spatial-engine.ts";
import { MAX_SPEED, MIN_SPEED, SPATIAL_SHADERS } from "./spatial-shaders.ts";

export const patternSchema = z.object({
  /** An entertainment area, a room, or a zone. */
  stage: z.string().trim().min(1),
  shader: z.enum(SPATIAL_SHADERS),
  speed: z.number().min(MIN_SPEED).max(MAX_SPEED).default(1),
  intensity: z.number().min(0).max(1).default(1),
});

export type SpaceSummary = Pick<Space, "id" | "title" | "detail">;
export type SpaceApplied = { space: string; warnings: string[] };

/** What an agent or a script can ask of the lights. Rooms, scenes, spaces and stages go by name or by id. */
export type HueControl = {
  /** The whole house, for a reader. Nothing here looks inside. */
  house: () => Promise<unknown>;
  setRoom: (room: string, on: boolean | undefined, brightness: number | undefined) => Promise<RoomSet>;
  recallScene: (scene: string, room: string) => Promise<ScenePlayed>;
  startEffect: (room: string, animation: AnimationName) => Promise<StartedEffect>;
  stopEffect: () => Promise<MotionStop>;
  /** Does what a sentence says. Its result depends on the sentence. */
  run: (text: string) => Promise<unknown>;
  spaces: () => Promise<SpaceSummary[]>;
  applySpace: (space: string) => Promise<SpaceApplied>;
  startPattern: (settings: SpatialSettings) => Promise<SpatialStatus>;
  stopPattern: () => Promise<MotionStop>;
  signal: (request: SignalRequest) => Promise<Signalled>;
};

export type SharedPorts = {
  /** The web server when it is up, or null. Asked before each request, because it can come and go. */
  findServer: () => Promise<HueControl | null>;
  /** This process, talking to the bridge itself. */
  direct: HueControl;
  /** Ends whatever this process moves. */
  endOwn: () => Promise<MotionStop>;
};

/**
 * Leaves the lamps to the web server when there is one, so that a page sees and can stop what an agent started. Two processes
 * cannot see what the other one moves.
 */
export function shareControl({ findServer, direct, endOwn }: SharedPorts): HueControl {
  const ask = async (): Promise<HueControl> => (await findServer()) ?? direct;

  /** A server that has come up since then must not find this process moving the same lamps. */
  async function change<T>(work: (control: HueControl) => Promise<T>): Promise<T> {
    const server = await findServer();
    if (server === null) return work(direct);
    await endOwn();
    return work(server);
  }

  async function stop(work: (control: HueControl) => Promise<MotionStop>): Promise<MotionStop> {
    const server = await findServer();
    return server === null ? work(direct) : joinStops(await endOwn(), await work(server));
  }

  return {
    house: async () => (await ask()).house(),
    spaces: async () => (await ask()).spaces(),
    setRoom: (...args) => change((control) => control.setRoom(...args)),
    recallScene: (...args) => change((control) => control.recallScene(...args)),
    startEffect: (...args) => change((control) => control.startEffect(...args)),
    run: (...args) => change((control) => control.run(...args)),
    applySpace: (...args) => change((control) => control.applySpace(...args)),
    startPattern: (...args) => change((control) => control.startPattern(...args)),
    signal: (...args) => change((control) => control.signal(...args)),
    stopEffect: () => stop((control) => control.stopEffect()),
    stopPattern: () => stop((control) => control.stopPattern()),
  };
}
