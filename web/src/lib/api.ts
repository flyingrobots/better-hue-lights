import type { HealthReport, LampHealth } from "../../../src/lamp-health";
import type { Pattern, PatternRecipe } from "../../../src/spatial-recipes";
import type { Point, ShaderClock } from "../../../src/spatial-shaders";
import type { LightSnapshot } from "./scene-audition";

export type { LampHealth };

export type Gamut = Record<"red" | "green" | "blue", { x: number; y: number }>;

/** What a light can do, from the least to the most. Each one can also do what the ones before it can. */
export type LightCapability = "switch" | "dimmable" | "white_ambiance" | "color" | "gradient";

export type HouseLight = {
  id: string;
  name: string;
  roomName: string | null;
  on: boolean;
  brightness: number | null;
  color: boolean;
  xy: { x: number; y: number } | null;
  mirek: number | null;
  mirekMin: number | null;
  mirekMax: number | null;
  dimmable: boolean;
  capabilities: LightCapability;
  /** The corners of the colors this bulb can show. Null when it has no color, or does not report them. */
  gamut: Gamut | null;
  gamutType: string | null;
  /** The bridge's own effects for this light, such as candle. */
  effects: string[];
  /** The one of them that runs now. A lamp that is off can keep one for when it comes on. */
  activeEffect: string | null;
  reachable: boolean | null;
};

/** Zones overlap rooms and each other. Only a room is the one home of a light. */
export type HouseRoom = {
  id: string;
  kind: "room" | "zone";
  name: string;
  groupedLightId: string | null;
  lightIds: string[];
};

export type SceneColorShare = {
  css: string;
  hex: string;
  percent: number;
  lights: number;
  kelvin: number | null;
  label: string;
};

export type HouseScene = {
  id: string;
  name: string;
  /** The room or zone this scene belongs to. */
  roomId: string | null;
  roomName: string | null;
  colors: string[];
  allocation: SceneColorShare[];
  brightness: number | null;
  mirek: number | null;
  active: boolean;
  /** The bridge has two or more colors to move this scene through. */
  hasPalette: boolean;
  /** The bridge is moving this scene through its palette now. */
  dynamic: boolean;
  thumbUrl?: string;
};

/** The effect the server is running in a room or zone. */
export type ActiveAnimation = { roomId: string; room: string; animation: string };

/** One dot on the floorplan: a lamp, or one segment of a gradient lamp. */
export type StagePoint = Point & { id: string; name: string; lightId: string | null; channelId: number | null; reachable: boolean | null };

/** A set of lamps a light pattern can cross. */
export type Stage = {
  id: string;
  kind: "area" | "room" | "zone";
  name: string;
  /** `stream` is 50 frames a second. With `writes` the lamps take turns. */
  mode: "stream" | "writes";
  points: StagePoint[];
  lightIds: string[];
  moved: boolean;
};

export type SpatialSettings = { stage: string; shader: Pattern; speed: number; intensity: number };

/** The light pattern the server is running. */
export type SpatialStatus = Omit<SpatialSettings, "stage"> & { stageId: string; stage: string; mode: Stage["mode"]; seed: number; time: number; lightIds: string[] };

/** The same with this page's clock, so that it can work out the pattern's time later on. */
export type RunningPattern = SpatialStatus & ShaderClock;

export type House = {
  activeAnimation?: ActiveAnimation | null;
  activeSpatial?: SpatialStatus | null;
  /** Rises with every change on the server, so two answers can be put in order. */
  revision?: number;
  /** Rooms first, then zones. */
  rooms: HouseRoom[];
  lights: HouseLight[];
  scenes: HouseScene[];
};

/** What changed since the last message on the live stream. */
export type HousePatch = {
  revision: number;
  lights: HouseLight[];
  scenes: Array<{ id: string; active: boolean; dynamic: boolean }>;
};

export type SpaceAction = {
  roomId?: string;
  /** Sets every room the space does not name. */
  home?: boolean;
  on: boolean;
  brightness?: number;
  mirek?: number;
  xy?: { x: number; y: number };
};

export type Space = { id: string; title: string; detail: string; actions: SpaceAction[] };

/** The spaces, and the one that can be taken back. */
export type SpaceListing = { spaces: Space[]; canUndoSpace: { title: string } | null };

export type WriteResult = {
  ok: true;
  warnings: string[];
  house: House;
};

async function readError(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
      return body.error;
    }
  } catch {
    return `request failed (${response.status})`;
  }
  return `request failed (${response.status})`;
}

export async function fetchHouse(): Promise<House> {
  const response = await fetch("/api/house");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as House;
}

/** What the server's diary says about each lamp over the last seven days. */
export async function fetchHealth(): Promise<LampHealth[]> {
  const response = await fetch("/api/health");
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as HealthReport).lights;
}

const STREAM_RETRY_MS = 5_000;
/** A phone can kill the connection of a page in the background without telling it. */
const HIDDEN_TOO_LONG_MS = 20_000;

export type HouseHandlers = {
  house: (house: House) => void;
  patch: (patch: HousePatch) => void;
  animation: (active: ActiveAnimation | null) => void;
  spatial: (active: SpatialStatus | null) => void;
  /** An agent shows a recipe. Nothing has been started or saved. */
  preview: (recipe: PatternRecipe) => void;
  patterns: (saved: PatternRecipe[]) => void;
  closed: () => void;
};

/** Follows live changes until the returned function is called. Each connection starts with a whole house. */
export function followHouse(handlers: HouseHandlers): () => void {
  let source: EventSource | null = null;
  let retry: number | undefined;
  let hiddenAt: number | null = null;

  function open(): void {
    window.clearTimeout(retry);
    source?.close();
    const next = new EventSource("/api/events");
    source = next;
    next.addEventListener("house", (event: MessageEvent<string>) => handlers.house(JSON.parse(event.data) as House));
    next.addEventListener("patch", (event: MessageEvent<string>) => handlers.patch(JSON.parse(event.data) as HousePatch));
    next.addEventListener("animation", (event: MessageEvent<string>) =>
      handlers.animation((JSON.parse(event.data) as { activeAnimation: ActiveAnimation | null }).activeAnimation),
    );
    next.addEventListener("spatial", (event: MessageEvent<string>) =>
      handlers.spatial((JSON.parse(event.data) as { activeSpatial: SpatialStatus | null }).activeSpatial),
    );
    next.addEventListener("pattern_preview", (event: MessageEvent<string>) => handlers.preview((JSON.parse(event.data) as { recipe: PatternRecipe }).recipe));
    next.addEventListener("patterns", (event: MessageEvent<string>) => handlers.patterns((JSON.parse(event.data) as { patterns: PatternRecipe[] }).patterns));
    next.addEventListener("error", () => {
      handlers.closed();
      // The browser retries a dropped connection itself, but gives up on an error page, such as the proxy's during a restart.
      if (next.readyState === EventSource.CLOSED) retry = window.setTimeout(open, STREAM_RETRY_MS);
    });
  }

  function onVisibility(): void {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    if (hiddenAt !== null && Date.now() - hiddenAt > HIDDEN_TOO_LONG_MS) open();
    hiddenAt = null;
  }

  open();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.clearTimeout(retry);
    source?.close();
  };
}

export async function putLight(id: string, patch: Record<string, unknown>): Promise<WriteResult> {
  const response = await fetch(`/api/lights/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

export async function putRoom(id: string, patch: Record<string, unknown>): Promise<WriteResult> {
  const response = await fetch(`/api/rooms/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

/** Starts an effect on every lamp of the room that has it, or ends them all with `no_effect`. */
export async function setRoomEffect(id: string, effect: string): Promise<WriteResult> {
  const response = await fetch(`/api/rooms/${id}/effect`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ effect }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

/** A dynamic recall lets the bridge move the lamps through the scene's palette by itself. With `durationMs` it fades there. */
export async function recallScene(id: string, dynamic = false, durationMs?: number): Promise<WriteResult> {
  const response = await fetch(`/api/scenes/${id}/recall`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dynamic, durationMs }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

export async function restoreRoom(id: string, lights: readonly LightSnapshot[], durationMs?: number): Promise<WriteResult> {
  const response = await fetch(`/api/rooms/${id}/restore`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lights, durationMs }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

export async function runCommand(text: string): Promise<WriteResult> {
  const response = await fetch("/api/command", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

export async function startAnimation(room: string, animation: string): Promise<ActiveAnimation | null> {
  const response = await fetch("/api/animations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ room, animation }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { activeAnimation?: ActiveAnimation | null }).activeAnimation ?? null;
}

/** Answers with the house as it was before the effect. */
export async function stopAnimation(): Promise<WriteResult> {
  const response = await fetch("/api/animations/stop", { method: "POST" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

export async function fetchStages(): Promise<Stage[]> {
  const response = await fetch("/api/spatial");
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { stages: Stage[] }).stages;
}

/** Runs until it is stopped. On the same stage it only changes the settings. */
export async function startSpatial(settings: SpatialSettings): Promise<SpatialStatus> {
  const response = await fetch("/api/spatial/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(settings) });
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { running: SpatialStatus }).running;
}

/** Answers with the house as it was before the pattern. */
export async function stopSpatial(): Promise<WriteResult> {
  const response = await fetch("/api/spatial/stop", { method: "POST" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

export async function fetchPatterns(): Promise<PatternRecipe[]> {
  return readPatterns(await fetch("/api/patterns"));
}

export async function savePattern(recipe: PatternRecipe): Promise<PatternRecipe[]> {
  return readPatterns(await fetch("/api/patterns", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(recipe) }));
}

export async function deletePattern(id: string): Promise<PatternRecipe[]> {
  return readPatterns(await fetch(`/api/patterns/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

async function readPatterns(response: Response): Promise<PatternRecipe[]> {
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { patterns: PatternRecipe[] }).patterns;
}

export async function savePositions(stageId: string, points: Record<string, Point>): Promise<Stage> {
  return readStage(
    await fetch(`/api/floorplan/${encodeURIComponent(stageId)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ points }) }),
  );
}

export async function resetPositions(stageId: string): Promise<Stage> {
  return readStage(await fetch(`/api/floorplan/${encodeURIComponent(stageId)}`, { method: "DELETE" }));
}

async function readStage(response: Response): Promise<Stage> {
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { stage: Stage }).stage;
}

export async function fetchSpaces(): Promise<SpaceListing> {
  const response = await fetch("/api/spaces");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as SpaceListing;
}

/** `current` takes the actions from how the rooms are now. Without an id it makes a new space. */
export async function saveSpace(save: { id?: string; title: string } & ({ actions: SpaceAction[] } | { current: true })): Promise<Space[]> {
  return readSpaces(
    await fetch("/api/spaces", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(save) }),
  );
}

export async function deleteSpace(id: string): Promise<Space[]> {
  return readSpaces(await fetch(`/api/spaces/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

async function readSpaces(response: Response): Promise<Space[]> {
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { spaces: Space[] }).spaces;
}

export async function applySpace(id: string): Promise<WriteResult> {
  const response = await fetch(`/api/spaces/${encodeURIComponent(id)}`, { method: "POST" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}

/** Puts every light back to how it was before the last space. */
export async function undoSpace(): Promise<WriteResult> {
  const response = await fetch("/api/spaces/undo", { method: "POST" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as WriteResult;
}
