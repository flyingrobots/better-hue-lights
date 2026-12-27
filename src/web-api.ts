import { z } from "zod";
import { APP_NAME } from "./app-name.ts";
import { ANIMATIONS, type AnimationName } from "./command.ts";
import { executeCommand, type CommandResult } from "./control.ts";
import { MAX_CHANNELS, MAX_LEVEL } from "./entertainment.ts";
import { positionsSchema } from "./floorplan.ts";
import type { House, HouseScene } from "./house.ts";
import { patternSchema } from "./hue-control.ts";
import type { HealthReport } from "./lamp-health.ts";
import { fetchEntertainmentAreas, type HueSession } from "./hue-session.ts";
import type { LampOwner } from "./lamp-owner.ts";
import { ensureSceneThumb, readThumbFile, sceneSignature } from "./scene-thumbs.ts";
import { lampsForEffect, lightPatchSchema, playScene, requireEffect, restoreRoomLights, roomEffectSchema, roomPatchSchema, roomRestoreSchema, sceneRecallSchema, writeLight, writeRoom, writeRoomEffect } from "./light-write.ts";
import { createPatternLibrary, filePatternStore, requireSafe, withId, type PatternLibrary } from "./pattern-library.ts";
import { publicHouse, type PublicHouse } from "./public-house.ts";
import { recipeDraftSchema } from "./recipe-schema.ts";
import { refusal } from "./request-guard.ts";
import { signalSchema } from "./signal.ts";
import { createSpaces, fileSpaceStore, spaceSaveSchema, type Spaces } from "./space-mode.ts";
import type { SpaceUndo } from "./space-undo.ts";
import type { PatternRecipe } from "./spatial-recipes.ts";

const commandSchema = z.object({
  text: z.string().trim().min(1).max(240),
});

const animationSchema = z.object({
  room: z.string().trim().min(1),
  animation: z.enum(ANIMATIONS),
});

const levelSchema = z.number().int().min(0).max(MAX_LEVEL);

const entertainmentStartSchema = z.object({
  /** An id, or a name as the Hue app shows it. */
  area: z.string().trim().min(1),
  channels: z
    .array(z.object({ channelId: z.number().int().min(0).max(255), r: levelSchema, g: levelSchema, b: levelSchema }))
    .max(MAX_CHANNELS)
    .default([]),
});

const floorplanSaveSchema = z.object({ points: positionsSchema });

const storedSpaces = createSpaces(fileSpaceStore());
const storedPatterns = createPatternLibrary(filePatternStore());

const idPattern = /^[A-Za-z0-9-]+$/;

export type WebApiDeps = {
  session: () => HueSession;
  /** Everything that changes a lamp goes through it. */
  lamps: LampOwner;
  /** Left out, spaces come from `spaces.json` in the config folder. */
  spaces?: Spaces;
  /** Applies spaces, and takes the last one back. */
  spaceUndo: SpaceUndo;
  /** Left out, saved recipes come from `patterns.json` in the config folder. */
  patterns?: PatternLibrary;
  /** Shows a recipe on the open pages, and says on how many. */
  preview?: (recipe: PatternRecipe) => number;
  ensureThumb?: (scene: HouseScene) => Promise<string>;
  /** Opens one browser's live feed. Throws when no bridge is paired. */
  events?: () => ReadableStream<Uint8Array>;
  /** What the health diary knows about each lamp. Asks no bridge, because `/api/health` has to be quick. */
  health?: () => Promise<HealthReport>;
  /** Host names the server may be reached by, besides the ones an outsider cannot own. */
  allowedHosts?: readonly string[];
};

export async function handleApi(request: Request, deps: WebApiDeps): Promise<Response | null> {
  const url = new URL(request.url, "http://127.0.0.1");
  if (!url.pathname.startsWith("/api/")) return null;
  const refused = refusal(url, request.headers.get("origin"), deps.allowedHosts ?? []);
  if (refused !== null) return json({ error: refused }, 403);
  try {
    return await route(request, url, deps);
  } catch (error) {
    const message = error instanceof Error && error.message.length > 0 ? error.message : String(error);
    console.error(message);
    const status = message.includes("not paired") ? 503 : 400;
    return json({ error: message }, status);
  }
}

async function route(request: Request, url: URL, deps: WebApiDeps): Promise<Response> {
  const spaces = deps.spaces ?? storedSpaces;
  const patterns = deps.patterns ?? storedPatterns;
  const { lamps } = deps;
  const shown = (house: House): PublicHouse => publicHouse(house, lamps);
  if (request.method === "GET" && url.pathname === "/api/health") {
    // Tells a program that it has found this server and not another one. It asks no bridge, so it is quick.
    return json({ app: APP_NAME, ...(await deps.health?.()) });
  }

  if (request.method === "GET" && url.pathname === "/api/house") {
    const house = await deps.session().snapshot({ fresh: true });
    return json(shown(house));
  }

  if (request.method === "GET" && url.pathname === "/api/events" && deps.events !== undefined) {
    return new Response(deps.events(), {
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
    });
  }

  const lightMatch = url.pathname.match(/^\/api\/lights\/([^/]+)$/);
  if (request.method === "PUT" && lightMatch?.[1] !== undefined) {
    const lightId = decodeId(lightMatch[1]);
    const patch = lightPatchSchema.parse(await readJson(request));
    const session = deps.session();
    const house = await session.snapshot();
    const light = house.lights.find((candidate) => candidate.id === lightId);
    if (light === undefined) throw new Error("no light matches that id");
    if (patch.effect !== undefined) requireEffect(light, patch.effect);
    const warnings = await lamps.write([lightId], () => writeLight(session, lightId, patch));
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const restoreMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/restore$/);
  if (request.method === "POST" && restoreMatch?.[1] !== undefined) {
    const roomId = decodeId(restoreMatch[1]);
    const body = roomRestoreSchema.parse(await readJson(request));
    const session = deps.session();
    const house = await session.snapshot();
    const warnings = await lamps.write(lightIdsIn(house, roomId), () => restoreRoomLights(session, house, roomId, body.lights, body.durationMs));
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const effectMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/effect$/);
  if (request.method === "POST" && effectMatch?.[1] !== undefined) {
    const roomId = decodeId(effectMatch[1]);
    const { effect } = roomEffectSchema.parse(await readJson(request));
    const session = deps.session();
    // Refused before the write, so that a room that cannot do it keeps what is running in it.
    const lightIds = lampsForEffect(await session.snapshot(), roomId, effect).map(({ id }) => id);
    // The levels are read inside the write, when an effect or a signal has already given the lamps back.
    const warnings = await lamps.write(lightIds, async () => writeRoomEffect(session, await session.refreshLights(), roomId, effect));
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
  if (request.method === "PUT" && roomMatch?.[1] !== undefined) {
    const roomId = decodeId(roomMatch[1]);
    const patch = roomPatchSchema.parse(await readJson(request));
    const session = deps.session();
    const house = await session.snapshot();
    const warnings = await lamps.write(lightIdsIn(house, roomId), () => writeRoom(session, house, roomId, patch));
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const thumbMatch = url.pathname.match(/^\/api\/scenes\/([^/]+)\/thumb$/);
  if (request.method === "GET" && thumbMatch?.[1] !== undefined) {
    const sceneId = decodeId(thumbMatch[1]);
    const house = await deps.session().snapshot();
    const scene = house.scenes.find((candidate) => candidate.id === sceneId);
    if (scene === undefined) return json({ error: "no scene matches that id" }, 404);
    const sig = sceneSignature(scene);
    if (url.searchParams.get("sig") !== sig) return json({ error: "thumbnail signature does not match" }, 404);
    const path = await (deps.ensureThumb ?? ensureSceneThumb)(scene);
    const file = await readThumbFile(path);
    if (file === null) throw new Error("thumbnail render wrote no image");
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "content-type": file.type,
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  }

  const sceneMatch = url.pathname.match(/^\/api\/scenes\/([^/]+)\/recall$/);
  if (request.method === "POST" && sceneMatch?.[1] !== undefined) {
    const sceneId = decodeId(sceneMatch[1]);
    const text = await request.text();
    const { dynamic = false, durationMs } = sceneRecallSchema.parse(text === "" ? {} : JSON.parse(text));
    const session = deps.session();
    const house = await session.snapshot();
    const scene = house.scenes.find((candidate) => candidate.id === sceneId);
    if (scene === undefined) throw new Error("no scene matches that id");
    const warnings = await lamps.write(lightIdsIn(house, scene.roomId), () => playScene(session, sceneId, dynamic, durationMs));
    return json({ ok: true, warnings, scene: scene.name, room: scene.roomName, house: shown(await session.refreshLights(sceneId, dynamic)) });
  }

  if (request.method === "GET" && url.pathname === "/api/spaces") {
    return json({ spaces: await spaces.list(await deps.session().snapshot()), canUndoSpace: deps.spaceUndo.offer() });
  }

  if (request.method === "POST" && url.pathname === "/api/spaces") {
    const save = spaceSaveSchema.parse(await readJson(request));
    const house = await deps.session().snapshot();
    // A room that signals is saved in its own light.
    const space = await spaces.save(lamps.steady(house), save);
    return json({ ok: true, space, spaces: await spaces.list(house) });
  }

  // Before the route for one space, which would take "undo" for an id.
  if (request.method === "POST" && url.pathname === "/api/spaces/undo") {
    const session = deps.session();
    const warnings = await deps.spaceUndo.putBack(lamps, session);
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const spaceMatch = url.pathname.match(/^\/api\/spaces\/([^/]+)$/);
  if (request.method === "POST" && spaceMatch?.[1] !== undefined) {
    const spaceId = decodeId(spaceMatch[1]);
    const session = deps.session();
    const house = await session.snapshot();
    const space = (await spaces.list(house)).find((candidate) => candidate.id === spaceId);
    if (space === undefined) throw new Error("no space matches that id");
    const warnings = await deps.spaceUndo.apply(lamps, session, space);
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  if (request.method === "DELETE" && spaceMatch?.[1] !== undefined) {
    const house = await deps.session().snapshot();
    await spaces.remove(house, decodeId(spaceMatch[1]));
    return json({ ok: true, spaces: await spaces.list(house) });
  }

  if (request.method === "POST" && url.pathname === "/api/command") {
    const body = commandSchema.parse(await readJson(request));
    const session = deps.session();
    const result = await executeCommand(lamps, session, body.text);
    return json({ ok: true, result: summarize(result), warnings: "warnings" in result ? result.warnings : [], house: shown(await session.refreshLights()) });
  }

  if (request.method === "POST" && url.pathname === "/api/signal") {
    const signal = signalSchema.parse(await readJson(request));
    return json({ ok: true, ...(await lamps.signal(deps.session(), signal)) });
  }

  if (request.method === "POST" && url.pathname === "/api/animations") {
    const body = animationSchema.parse(await readJson(request));
    const started = await lamps.startEffect(deps.session(), body.room, body.animation);
    return json({ ok: true, ...started, activeAnimation: lamps.effects.status() });
  }

  if (request.method === "POST" && url.pathname === "/api/animations/stop") {
    const session = deps.session();
    const stopped = await lamps.stopEffect();
    return json({ ok: true, ...stopped, activeAnimation: lamps.effects.status(), house: shown(await session.refreshLights()) });
  }

  if (request.method === "GET" && url.pathname === "/api/entertainment") {
    const areas = await fetchEntertainmentAreas(deps.session());
    return json({ areas, stream: lamps.stream.status() });
  }

  if (request.method === "POST" && url.pathname === "/api/entertainment/start") {
    const { area, channels } = entertainmentStartSchema.parse(await readJson(request));
    return json({ ok: true, stream: await lamps.startStream(deps.session(), area, channels) });
  }

  if (request.method === "POST" && url.pathname === "/api/entertainment/stop") {
    return json({ ok: true, ...(await lamps.stopStream()), stream: lamps.stream.status() });
  }

  if (request.method === "GET" && url.pathname === "/api/spatial") {
    const stages = await lamps.spatial.stages(deps.session());
    return json({ stages, running: lamps.spatial.status() });
  }

  if (request.method === "POST" && url.pathname === "/api/spatial/start") {
    const settings = patternSchema.parse(await readJson(request));
    return json({ ok: true, running: await lamps.startPattern(deps.session(), settings) });
  }

  if (request.method === "POST" && url.pathname === "/api/spatial/stop") {
    const session = deps.session();
    const stopped = await lamps.stopPattern();
    return json({ ok: true, ...stopped, house: shown(await session.refreshLights()) });
  }

  if (request.method === "GET" && url.pathname === "/api/patterns") {
    return json({ patterns: await patterns.list() });
  }

  if (request.method === "POST" && url.pathname === "/api/patterns") {
    const pattern = await patterns.save(recipeDraftSchema.parse(await readJson(request)));
    return json({ ok: true, pattern, patterns: await patterns.list() });
  }

  // The recipe gets its id here, so that saving what the page shows keeps it the same one.
  if (request.method === "POST" && url.pathname === "/api/patterns/preview") {
    const recipe = requireSafe(withId(recipeDraftSchema.parse(await readJson(request))));
    return json({ ok: true, recipe, pages: deps.preview?.(recipe) ?? 0 });
  }

  const patternMatch = url.pathname.match(/^\/api\/patterns\/([^/]+)$/);
  if (request.method === "DELETE" && patternMatch?.[1] !== undefined) {
    const pattern = await patterns.remove(decodeURIComponent(patternMatch[1]));
    return json({ ok: true, pattern, patterns: await patterns.list() });
  }

  const floorplanMatch = url.pathname.match(/^\/api\/floorplan\/([^/]+)$/);
  if (request.method === "PUT" && floorplanMatch?.[1] !== undefined) {
    const stageId = decodeId(floorplanMatch[1]);
    const { points } = floorplanSaveSchema.parse(await readJson(request));
    return json({ ok: true, stage: await lamps.spatial.place(deps.session(), stageId, points) });
  }

  if (request.method === "DELETE" && floorplanMatch?.[1] !== undefined) {
    return json({ ok: true, stage: await lamps.spatial.place(deps.session(), decodeId(floorplanMatch[1]), null) });
  }

  return json({ error: "no such route" }, 404);
}

function lightIdsIn(house: House, roomId: string | null): string[] {
  return house.rooms.find((room) => room.id === roomId)?.lightIds ?? [];
}

function summarize(result: CommandResult): unknown {
  return "rooms" in result ? { kind: "house" } : result;
}

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length === 0) throw new Error("request body is empty");
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

function decodeId(value: string): string {
  const id = decodeURIComponent(value);
  if (!idPattern.test(id)) throw new Error("id is not a bridge resource id");
  return id;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export type { AnimationName };
