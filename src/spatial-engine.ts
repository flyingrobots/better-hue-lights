import { createClipPainter } from "./clip-painter.ts";
import { MAX_LEVEL, type Entertainment } from "./entertainment.ts";
import { buildStages, type Floorplan, type Stage } from "./floorplan.ts";
import type { EntertainmentArea, HouseLight } from "./house.ts";
import { fetchChannelLights, fetchEntertainmentAreas, type HueSession } from "./hue-session.ts";
import type { JsonFile } from "./json-file.ts";
import { messageOf, restoreLamps, unique, type MotionStop } from "./lamp-restore.ts";
import { requireSafe, resolveRecipe } from "./pattern-library.ts";
import { evaluatePattern, patternName, type Pattern, type PatternRecipe } from "./spatial-recipes.ts";
import { isShader, timeAt, type Point, type Rgb, type ShaderClock } from "./spatial-shaders.ts";

const RESTORE_FADE_MS = 400;

export type SpatialSettings = {
  /** The id of an entertainment area, a room, or a zone. */
  stage: string;
  /** A built-in shader, the id or the name of a saved recipe, or a recipe of its own. */
  shader: string | PatternRecipe;
  speed: number;
  /** From 0, which is black, to 1. */
  intensity: number;
};

export type SpatialStatus = Omit<SpatialSettings, "stage" | "shader"> & {
  stageId: string;
  stage: string;
  kind: Stage["kind"];
  mode: Stage["mode"];
  /** A recipe is here in full. With `seed` and `time` it is all a page needs to draw the same picture. */
  shader: Pattern;
  seed: number;
  /** The pattern's own time in seconds, now. */
  time: number;
  lightIds: string[];
};

export type SpatialSession = Pick<HueSession, "credentials" | "request" | "snapshot" | "refreshLights">;

export type SpatialPorts = {
  entertainment: Entertainment;
  floorplan: JsonFile<Floorplan>;
  /** The saved recipes. */
  recipes: () => Promise<PatternRecipe[]>;
  /** Ends the room effect and the signals, and waits until their lamps are back. */
  endOthers: () => Promise<unknown>;
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  /** A whole number that decides where lightning strikes. */
  seed: () => number;
  log: (line: string) => void;
};

export type SpatialEngine = {
  stages: (session: SpatialSession) => Promise<Stage[]>;
  /** Runs until it is stopped. Starting again on the same stage only changes the settings. */
  start: (session: SpatialSession, settings: SpatialSettings) => Promise<SpatialStatus>;
  /** Puts the lamps back to how they were before the start. */
  stop: () => Promise<MotionStop>;
  /** Stops the pattern if it uses any of these lights, so that a write to them lasts. */
  release: (lightIds: readonly string[]) => Promise<MotionStop>;
  /** Moves these dots, or with null puts every dot of the stage back to where it started. */
  place: (session: SpatialSession, stageId: string, positions: Record<string, Point> | null) => Promise<Stage>;
  status: () => SpatialStatus | null;
  /** Calls back when a pattern starts, changes, or ends. */
  onChange: (listener: () => void) => () => void;
};

type Running = {
  session: SpatialSession;
  stage: Stage;
  settings: SpatialSettings;
  pattern: Pattern;
  seed: number;
  clock: ShaderClock;
  before: HouseLight[];
  end: () => Promise<unknown>;
};

/** Moves one light pattern across one set of lamps at a time. */
export function createSpatialEngine(ports: SpatialPorts): SpatialEngine {
  let running: Running | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  /** Starts, stops, and moves wait for each other. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  }

  function announce(): void {
    for (const listener of listeners) listener();
  }

  async function survey(session: SpatialSession): Promise<{ stages: Stage[]; areas: EntertainmentArea[] }> {
    const [house, areas, plan] = await Promise.all([session.snapshot(), fetchEntertainmentAreas(session), ports.floorplan.read()]);
    const channelLights = areas.length === 0 ? new Map<string, string>() : await fetchChannelLights(session);
    return { areas, stages: buildStages(house, areas, channelLights, plan ?? {}) };
  }

  /** Every recipe is checked here, wherever it comes from, because a file can be edited by hand. */
  async function patternFor(shader: SpatialSettings["shader"]): Promise<Pattern> {
    if (typeof shader === "string" && isShader(shader)) return shader;
    const recipe = typeof shader === "string" ? resolveRecipe(shader, await ports.recipes()) : shader;
    // A slider sends the running recipe again and again, and a check takes long enough to hold up the stream.
    return JSON.stringify(recipe) === JSON.stringify(running?.pattern) ? recipe : requireSafe(recipe);
  }

  async function begin(session: SpatialSession, settings: SpatialSettings): Promise<SpatialStatus> {
    const pattern = await patternFor(settings.shader);
    const { stages, areas } = await survey(session);
    const stage = findStage(stages, settings.stage);
    if (running !== null && sameDots(running.stage, stage)) {
      const now = ports.now();
      running.clock = { time: timeAt(running.clock, now), at: now, speed: settings.speed };
      running.settings = settings;
      running.pattern = pattern;
      running.stage = stage;
      announce();
      return statusOf(running);
    }
    refuseTaken(stage, areas);
    if (stage.mode === "writes" && stage.points.every((point) => point.reachable === false)) throw new Error(`no lamp in ${stage.name} is answering`);

    await halt();
    await ports.endOthers();
    await ports.entertainment.stop();
    const { lights } = await session.refreshLights();
    const run: Running = {
      session, stage, settings, pattern, seed: ports.seed(),
      clock: { time: 0, at: ports.now(), speed: settings.speed },
      before: lights.filter((light) => stage.lightIds.includes(light.id)),
      end: async () => undefined,
    };
    running = run;
    try {
      run.end = stage.mode === "stream" ? await openStream(run, stage) : openPainter(run, stage, run.before);
    } catch (error) {
      running = null;
      await restoreLamps(session, run.before, RESTORE_FADE_MS);
      throw error;
    }
    announce();
    return statusOf(run);
  }

  /** The bridge carries one stream, and a room's writes would fight a stream on the same lamps. */
  function refuseTaken(stage: Stage, areas: readonly EntertainmentArea[]): void {
    const own = ports.entertainment.status()?.areaId;
    const taken = areas.find((area) => area.active && area.id !== own && (stage.mode === "stream" || area.lightIds.some((id) => stage.lightIds.includes(id))));
    if (taken !== undefined) throw new Error(`another app is streaming to ${taken.name}`);
  }

  async function openStream(run: Running, stage: Stage): Promise<Running["end"]> {
    if (stage.areaId === null) throw new Error(`${stage.name} has no entertainment area`);
    await ports.entertainment.start(run.session, stage.areaId, [], {
      paint: () => colorsOf(run).flatMap(({ r, g, b }, index) => {
        const channelId = run.stage.points[index]?.channelId ?? null;
        return channelId === null ? [] : [{ channelId, r: r * MAX_LEVEL, g: g * MAX_LEVEL, b: b * MAX_LEVEL }];
      }),
      onEnded: () => {
        if (running !== run) return;
        // Another app has these lamps now, so they are not put back.
        running = null;
        announce();
      },
    });
    return ports.entertainment.stop;
  }

  function openPainter(run: Running, stage: Stage, lights: readonly HouseLight[]): Running["end"] {
    const answering = stage.points.flatMap((point) => (point.lightId === null || point.reachable === false ? [] : [point.lightId]));
    const isColor = new Set(lights.filter((light) => light.color).map((light) => light.id));
    const painter = createClipPainter(
      answering.map((id) => ({ id, color: isColor.has(id) })),
      () => {
        const colors = new Map(colorsOf(run).map((color, index) => [run.stage.points[index]?.id, color]));
        return { colors: answering.map((id) => colors.get(id) ?? { r: 0, g: 0, b: 0 }), sudden: run.pattern === "storm" };
      },
      {
        now: ports.now,
        setTimer: ports.setTimer,
        log: ports.log,
        write: async (id, body) => void (await run.session.request({ method: "PUT", path: `/clip/v2/resource/light/${id}`, body })),
        onGivenUp: () => void inTurn(async () => {
          if (running === run) await halt();
        }),
      },
    );
    return painter.stop;
  }

  function colorsOf({ stage, settings, pattern, clock, seed }: Running): Rgb[] {
    const time = timeAt(clock, ports.now());
    return stage.points.map((point) => evaluatePattern(pattern, point, time, { intensity: settings.intensity, seed }));
  }

  async function halt(): Promise<MotionStop> {
    const run = running;
    if (run === null) return { status: "idle", warnings: [] };
    running = null;
    announce();
    const problems: string[] = [];
    try {
      await run.end();
    } catch (error) {
      problems.push(messageOf(error));
    }
    const warnings = unique([...problems, ...(await restoreLamps(run.session, run.before, RESTORE_FADE_MS))]);
    for (const warning of warnings) ports.log(`after ${patternName(run.pattern)} in ${run.stage.name}: ${warning}`);
    return { status: "stopped", warnings };
  }

  function statusOf({ stage, settings, pattern, seed, clock }: Running): SpatialStatus {
    return {
      stageId: stage.id, stage: stage.name, kind: stage.kind,
      shader: pattern, speed: settings.speed, intensity: settings.intensity,
      mode: stage.mode, seed, time: timeAt(clock, ports.now()), lightIds: stage.lightIds,
    };
  }

  async function move(session: SpatialSession, stageId: string, positions: Record<string, Point> | null): Promise<Stage> {
    const stage = findStage((await survey(session)).stages, stageId);
    const stray = Object.keys(positions ?? {}).find((id) => !stage.points.some((point) => point.id === id));
    if (stray !== undefined) throw new Error(`${stage.name} has no lamp ${stray}`);
    const { [stageId]: moved = {}, ...others } = (await ports.floorplan.read()) ?? {};
    await ports.floorplan.write(positions === null ? others : { ...others, [stageId]: { ...moved, ...positions } });
    const placed = findStage((await survey(session)).stages, stageId);
    if (running !== null && sameDots(running.stage, placed)) running.stage = placed;
    return placed;
  }

  return {
    stages: async (session) => (await survey(session)).stages,
    start: (session, settings) => inTurn(() => begin(session, settings)),
    stop: () => inTurn(halt),
    release: (lightIds) => inTurn(async () => (running?.stage.lightIds.some((id) => lightIds.includes(id)) === true ? halt() : { status: "idle", warnings: [] })),
    place: (session, stageId, positions) => inTurn(() => move(session, stageId, positions)),
    status: () => (running === null ? null : statusOf(running)),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function findStage(stages: readonly Stage[], id: string): Stage {
  const stage = stages.find((candidate) => candidate.id === id);
  if (stage === undefined) throw new Error("no floorplan matches that id");
  return stage;
}

/** True when a running output can carry on with this stage. */
function sameDots(a: Stage, b: Stage): boolean {
  const key = ({ id, areaId, points }: Stage): string => JSON.stringify([id, areaId, points.map((point) => [point.id, point.channelId])]);
  return key(a) === key(b);
}
