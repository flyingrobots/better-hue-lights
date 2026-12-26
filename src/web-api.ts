import { z } from "zod";
import { ANIMATIONS, interpretCommand, type AnimationName, type Command } from "./command.ts";
import { activeAnimation, endAnimation, executeParsed, startAnimation, stopRoomAnimation, type ActiveAnimation } from "./control.ts";
import { MAX_CHANNELS, MAX_LEVEL, type Entertainment } from "./entertainment.ts";
import { positionsSchema } from "./floorplan.ts";
import { resolveRoom, type House, type HouseScene } from "./house.ts";
import { fetchEntertainmentAreas, type HueSession } from "./hue-session.ts";
import { ensureSceneThumb, readThumbFile, sceneSignature, thumbUrl } from "./scene-thumbs.ts";
import { lightPatchSchema, recallSceneById, restoreRoomLights, roomPatchSchema, roomRestoreSchema, sceneRecallSchema, writeLight, writeRoom } from "./light-write.ts";
import { refusal } from "./request-guard.ts";
import { applySpace, createSpaces, fileSpaceStore, spaceSaveSchema, type Spaces } from "./space-mode.ts";
import type { SpatialEngine, SpatialStatus } from "./spatial-engine.ts";
import { bridgeEntertainment, bridgeSpatial } from "./spatial-host.ts";
import { MAX_SPEED, MIN_SPEED, SPATIAL_SHADERS } from "./spatial-shaders.ts";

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

const spatialStartSchema = z.object({
  /** The id of an entertainment area, a room, or a zone. */
  stage: z.string().trim().min(1),
  shader: z.enum(SPATIAL_SHADERS),
  speed: z.number().min(MIN_SPEED).max(MAX_SPEED).default(1),
  intensity: z.number().min(0).max(1).default(1),
});

const floorplanSaveSchema = z.object({ points: positionsSchema });

const storedSpaces = createSpaces(fileSpaceStore());

const idPattern = /^[A-Za-z0-9-]+$/;

export type WebApiDeps = {
  session: () => HueSession;
  /** Left out, spaces come from `spaces.json` in the config folder. */
  spaces?: Spaces;
  /** Left out, streams go to the paired bridge. */
  entertainment?: Entertainment;
  /** Left out, light patterns run on the paired bridge. */
  spatial?: SpatialEngine;
  ensureThumb?: (scene: HouseScene) => Promise<string>;
  /** Opens one browser's live feed. Throws when no bridge is paired. */
  events?: () => ReadableStream<Uint8Array>;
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
  const entertainment = deps.entertainment ?? bridgeEntertainment;
  const spatial = deps.spatial ?? bridgeSpatial;
  const shown = (house: House): PublicHouse => publicHouse(house, spatial.status());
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
    if (!house.lights.some((light) => light.id === lightId)) throw new Error("no light matches that id");
    await freeLamps(spatial, [lightId]);
    const warnings = await writeLight(session, lightId, patch);
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const restoreMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/restore$/);
  if (request.method === "POST" && restoreMatch?.[1] !== undefined) {
    const roomId = decodeId(restoreMatch[1]);
    const body = roomRestoreSchema.parse(await readJson(request));
    const session = deps.session();
    const house = await session.snapshot();
    await freeLamps(spatial, lightIdsIn(house, roomId));
    const warnings = await restoreRoomLights(session, house, roomId, body.lights);
    return json({ ok: true, warnings, house: shown(await session.refreshLights()) });
  }

  const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
  if (request.method === "PUT" && roomMatch?.[1] !== undefined) {
    const roomId = decodeId(roomMatch[1]);
    const patch = roomPatchSchema.parse(await readJson(request));
    const session = deps.session();
    const house = await session.snapshot();
    await freeLamps(spatial, lightIdsIn(house, roomId));
    const warnings = await writeRoom(session, house, roomId, patch);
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
    const { dynamic = false } = sceneRecallSchema.parse(text === "" ? {} : JSON.parse(text));
    const session = deps.session();
    const house = await session.snapshot();
    const roomId = house.scenes.find((scene) => scene.id === sceneId)?.roomId ?? null;
    await freeLamps(spatial, lightIdsIn(house, roomId));
    const recalled = await recallSceneById(session, house, sceneId, dynamic);
    return json({ ok: true, warnings: [], ...recalled, house: shown(await session.refreshLights(sceneId, dynamic)) });
  }

  if (request.method === "GET" && url.pathname === "/api/spaces") {
    return json({ spaces: await spaces.list(await deps.session().snapshot()) });
  }

  if (request.method === "POST" && url.pathname === "/api/spaces") {
    const save = spaceSaveSchema.parse(await readJson(request));
    const house = await deps.session().snapshot();
    const space = await spaces.save(house, save);
    return json({ ok: true, space, spaces: await spaces.list(house) });
  }

  const spaceMatch = url.pathname.match(/^\/api\/spaces\/([^/]+)$/);
  if (request.method === "POST" && spaceMatch?.[1] !== undefined) {
    const spaceId = decodeId(spaceMatch[1]);
    const session = deps.session();
    const house = await session.snapshot();
    const space = (await spaces.list(house)).find((candidate) => candidate.id === spaceId);
    if (space === undefined) throw new Error("no space matches that id");
    await spatial.stop();
    await endAnimation();
    const warnings = await applySpace(session, house, space);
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
    const house = await session.snapshot();
    const command = interpretCommand(body.text, house);
    const patternStopped = await makeWay(spatial, house, command);
    // An effect remembers the light it starts from, which must not be a color of the pattern it ended.
    const done = await executeParsed(session, patternStopped ? await session.refreshLights() : house, command);
    const result = patternStopped && command.kind === "stop_animation" ? { status: "stopped" } : done;
    return json({ ok: true, result: summarize(result), house: shown(await session.refreshLights()) });
  }

  if (request.method === "POST" && url.pathname === "/api/animations") {
    const body = animationSchema.parse(await readJson(request));
    const session = deps.session();
    // Read after the stop, because the effect remembers this light, which must not be a color of the pattern.
    const house = (await spatial.stop()).status === "stopped" ? await session.refreshLights() : await session.snapshot();
    const started = startAnimation(session, house, body.room, body.animation);
    return json({ ok: true, ...started, activeAnimation: activeAnimation() });
  }

  if (request.method === "POST" && url.pathname === "/api/animations/stop") {
    const session = deps.session();
    const stopped = await endAnimation();
    return json({ ok: true, ...stopped, activeAnimation: activeAnimation(), house: shown(await session.refreshLights()) });
  }

  if (request.method === "GET" && url.pathname === "/api/entertainment") {
    const areas = await fetchEntertainmentAreas(deps.session());
    return json({ areas, stream: entertainment.status() });
  }

  if (request.method === "POST" && url.pathname === "/api/entertainment/start") {
    const { area, channels } = entertainmentStartSchema.parse(await readJson(request));
    await spatial.stop();
    return json({ ok: true, stream: await entertainment.start(deps.session(), area, channels) });
  }

  if (request.method === "POST" && url.pathname === "/api/entertainment/stop") {
    // The engine puts the lamps back as well.
    const { status } = await spatial.stop();
    const plain = await entertainment.stop();
    return json({ ok: true, status: status === "stopped" ? status : plain.status, stream: entertainment.status() });
  }

  if (request.method === "GET" && url.pathname === "/api/spatial") {
    const stages = await spatial.stages(deps.session());
    return json({ stages, running: spatial.status() });
  }

  if (request.method === "POST" && url.pathname === "/api/spatial/start") {
    const settings = spatialStartSchema.parse(await readJson(request));
    return json({ ok: true, running: await spatial.start(deps.session(), settings) });
  }

  if (request.method === "POST" && url.pathname === "/api/spatial/stop") {
    const session = deps.session();
    const stopped = await spatial.stop();
    return json({ ok: true, ...stopped, house: shown(await session.refreshLights()) });
  }

  const floorplanMatch = url.pathname.match(/^\/api\/floorplan\/([^/]+)$/);
  if (request.method === "PUT" && floorplanMatch?.[1] !== undefined) {
    const stageId = decodeId(floorplanMatch[1]);
    const { points } = floorplanSaveSchema.parse(await readJson(request));
    return json({ ok: true, stage: await spatial.place(deps.session(), stageId, points) });
  }

  if (request.method === "DELETE" && floorplanMatch?.[1] !== undefined) {
    return json({ ok: true, stage: await spatial.place(deps.session(), decodeId(floorplanMatch[1]), null) });
  }

  return json({ error: "no such route" }, 404);
}

/** Ends the pattern or the effect that uses any of these lamps, so that a write to them lasts. */
async function freeLamps(spatial: SpatialEngine, lightIds: readonly string[]): Promise<void> {
  await spatial.release(lightIds);
  await stopRoomAnimation({ lightIds: [...lightIds] });
}

/** Ends the light pattern where this command needs its lamps. True when one was running there. Commands end effects themselves. */
async function makeWay(spatial: SpatialEngine, house: House, command: Command): Promise<boolean> {
  switch (command.kind) {
    case "describe_house":
      return false;
    case "set_room":
    case "recall_scene":
      return (await spatial.release(resolveRoom(command.room, house).lightIds)).status === "stopped";
    case "animate_room":
    case "stop_animation":
      return (await spatial.stop()).status === "stopped";
    default: {
      const exhaustive: never = command;
      throw new Error(`unknown command ${String(exhaustive)}`);
    }
  }
}

function lightIdsIn(house: House, roomId: string | null): string[] {
  return house.rooms.find((room) => room.id === roomId)?.lightIds ?? [];
}

export type PublicHouse = House & { activeAnimation: ActiveAnimation | null; activeSpatial: SpatialStatus | null };

export function publicHouse(house: House, activeSpatial: SpatialStatus | null): PublicHouse {
  return {
    ...house,
    activeAnimation: activeAnimation(),
    activeSpatial,
    scenes: house.scenes.map((scene) => ({ ...scene, thumbUrl: thumbUrl(scene) })),
  };
}

function summarize(result: unknown): unknown {
  if (typeof result === "object" && result !== null && "rooms" in result && "lights" in result) {
    return { kind: "house" };
  }
  return result;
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
