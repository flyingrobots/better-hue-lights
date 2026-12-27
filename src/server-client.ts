import { z } from "zod";
import { APP_NAME } from "./app-name.ts";
import { ANIMATIONS } from "./command.ts";
import { requireChange, roomSet } from "./control.ts";
import type { StartedEffect } from "./effect-engine.ts";
import { resolveStage } from "./floorplan.ts";
import { resolveRoom, resolveScene } from "./house.ts";
import type { HueControl, PatternPreviewed, SpaceSummary } from "./hue-control.ts";
import { messageOf, type MotionStop } from "./lamp-restore.ts";
import { recipeSchema } from "./recipe-schema.ts";
import type { Signalled } from "./signal.ts";
import { resolveSpace } from "./space-mode.ts";
import type { SpatialStatus } from "./spatial-engine.ts";
import { SPATIAL_SHADERS } from "./spatial-shaders.ts";

const DEFAULT_URL = "http://127.0.0.1:4527";
/** Long enough for a server at the other end of a VPN, and short enough to wait for one that is off. */
const FIND_MS = 500;
/** Longer than a full line of signals takes. */
const ANSWER_MS = 60_000;

export type ClientPorts = {
  /** The part of `fetch` that is used here. */
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** A signal that aborts after this long. */
  timeout: (ms: number) => AbortSignal;
};

/** This machine itself. */
const PORTS: ClientPorts = { fetch: (url, init) => fetch(url, init), timeout: (ms) => AbortSignal.timeout(ms) };

const kind = z.enum(["room", "zone"]);
const warnings = z.array(z.string());
const warned = z.object({ warnings });
const refusedSchema = z.object({ error: z.string().min(1) });
// Loose, because the house is passed on as it is, and only these parts are used here.
const houseSchema = z.looseObject({
  rooms: z.array(z.looseObject({ id: z.string(), name: z.string(), kind })),
  scenes: z.array(z.looseObject({ id: z.string(), name: z.string(), roomId: z.string().nullable() })),
});
const stoppedSchema = z.object({ status: z.enum(["stopped", "idle"]), warnings }) satisfies z.ZodType<MotionStop>;
const startedSchema = z.object({ room: z.string(), animation: z.enum(ANIMATIONS), status: z.literal("started") }) satisfies z.ZodType<StartedEffect>;
const signalledSchema = z.object({ target: z.string(), lamps: z.array(z.string()), status: z.enum(["done", "cancelled"]), warnings }) satisfies z.ZodType<Signalled>;
const commandSchema = z.object({ result: z.looseObject({}), house: houseSchema });
const spacesSchema = z.object({ spaces: z.array(z.object({ id: z.string(), title: z.string(), detail: z.string() }) satisfies z.ZodType<SpaceSummary>) });
const stagesSchema = z.object({ stages: z.array(z.object({ id: z.string(), name: z.string(), kind: z.enum(["area", ...kind.options]) })) });
const patternRunning = z.object({
  running: z.object({
    stageId: z.string(),
    stage: z.string(),
    kind: z.enum(["area", ...kind.options]),
    shader: z.union([z.enum(SPATIAL_SHADERS), recipeSchema]),
    speed: z.number(),
    intensity: z.number(),
    mode: z.enum(["stream", "writes"]),
    seed: z.number(),
    time: z.number(),
    lightIds: z.array(z.string()),
  }) satisfies z.ZodType<SpatialStatus>,
});

const patternsSchema = z.object({ patterns: z.array(recipeSchema) });
const previewedSchema = z.object({ recipe: recipeSchema, pages: z.number() }) satisfies z.ZodType<PatternPreviewed>;
const patternSchema = z.object({ pattern: recipeSchema });

/**
 * The web server when it is up, or null. It throws when a server is there but refuses this address, because the lamps would
 * then have two owners and nobody would know.
 */
export async function findServer(base: string, ports: ClientPorts = PORTS): Promise<HueControl | null> {
  const url = routeUrl(base, "/api/health");
  let status: number;
  let text: string;
  try {
    const response = await ports.fetch(url, { method: "GET", signal: ports.timeout(FIND_MS) });
    status = response.status;
    text = await response.text();
  } catch {
    return null;
  }
  const answer = parseJson(text);
  if (status === 403) throw new Error(reasonOf(answer, status));
  return z.object({ app: z.literal(APP_NAME) }).safeParse(answer).success ? serverControl(base, ports) : null;
}

/** Where to look for the web server, from `BETTER_HUE_LIGHTS_URL`. */
export function serverUrl(setting: string | undefined): string {
  return setting === undefined || setting.trim() === "" ? DEFAULT_URL : setting.trim();
}

/** Asks the web server. Its routes take ids, so the names are looked up first, by the same rules as everywhere else. */
export function serverControl(base: string, ports: ClientPorts = PORTS): HueControl {
  async function ask<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    let status: number;
    let text: string;
    try {
      const response = await ports.fetch(routeUrl(base, path), {
        method,
        signal: ports.timeout(ANSWER_MS),
        ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      status = response.status;
      text = await response.text();
    } catch (error) {
      throw new Error(`the web server stopped answering (${messageOf(error)}), so it is not clear what was done`);
    }
    const answer = parseJson(text);
    if (status !== 200) throw new Error(reasonOf(answer, status));
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw new Error("the web server gave an answer this version cannot read; both need the same version");
    return parsed.data;
  }

  const house = () => ask("GET", "/api/house", houseSchema);
  const spaces = async () => (await ask("GET", "/api/spaces", spacesSchema)).spaces;

  return {
    house,
    setRoom: async (query, on, brightness, durationMs) => {
      requireChange(on, brightness);
      const room = resolveRoom(query, await house());
      const answer = await ask("PUT", `/api/rooms/${room.id}`, warned, { on, brightness, durationMs });
      return roomSet(room.name, on, brightness, answer.warnings);
    },
    recallScene: async (query, roomQuery, durationMs) => {
      const known = await house();
      const room = resolveRoom(roomQuery, known);
      const scene = resolveScene(query, known, room);
      const answer = await ask("POST", `/api/scenes/${scene.id}/recall`, warned, { durationMs });
      return { scene: scene.name, room: room.name, warnings: answer.warnings };
    },
    startEffect: (room, animation) => ask("POST", "/api/animations", startedSchema, { room, animation }),
    stopEffect: () => ask("POST", "/api/animations/stop", stoppedSchema),
    run: async (text) => {
      const answer = await ask("POST", "/api/command", commandSchema, { text });
      // The route names the house and sends it once, for the page.
      return answer.result.kind === "house" ? answer.house : answer.result;
    },
    spaces,
    applySpace: async (query) => {
      const space = resolveSpace(query, await spaces());
      const answer = await ask("POST", `/api/spaces/${space.id}`, warned);
      return { space: space.title, warnings: answer.warnings };
    },
    startPattern: async (settings) => {
      const { stages } = await ask("GET", "/api/spatial", stagesSchema);
      const { running } = await ask("POST", "/api/spatial/start", patternRunning, { ...settings, stage: resolveStage(settings.stage, stages).id });
      return running;
    },
    stopPattern: () => ask("POST", "/api/spatial/stop", stoppedSchema),
    patterns: async () => (await ask("GET", "/api/patterns", patternsSchema)).patterns,
    previewPattern: (draft) => ask("POST", "/api/patterns/preview", previewedSchema, draft),
    savePattern: async (draft) => (await ask("POST", "/api/patterns", patternSchema, draft)).pattern,
    deletePattern: async (id) => (await ask("DELETE", `/api/patterns/${encodeURIComponent(id)}`, patternSchema)).pattern,
    signal: (request) => ask("POST", "/api/signal", signalledSchema, request),
  };
}

function routeUrl(base: string, path: string): string {
  if (!/^https?:/.test(base) || !URL.canParse(base)) throw new Error(`BETTER_HUE_LIGHTS_URL is not a web address: ${base}`);
  return base.replace(/\/+$/, "") + path;
}

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return null;
  }
}

function reasonOf(answer: unknown, status: number): string {
  const refused = refusedSchema.safeParse(answer);
  return refused.success ? refused.data.error : `the web server answered HTTP ${status}`;
}
