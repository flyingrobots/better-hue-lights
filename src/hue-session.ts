import { existsSync, readFileSync } from "node:fs";
import { parseCredentials, type Credentials } from "./credentials.ts";
import { credentialsPath } from "./config-dir.ts";
import { applyHouseEvents } from "./house-events.ts";
import { lightDevices, parseChannelLights, parseEntertainmentAreas, parseHouse, type EntertainmentArea, type House } from "./house.ts";
import type { BridgeEvent } from "./hue-events.ts";
import { hueRequest } from "./hue-http.ts";
import type { HueCall } from "./ports.ts";

const CACHE_MS = 60_000;

export type SnapshotOptions = {
  fresh?: boolean;
  /** False starts a new read even when one is already running, because that one may have begun too early. */
  join?: boolean;
};

export type HueSession = {
  credentials: Credentials;
  request: (call: Omit<HueCall, "host" | "bridgeId" | "applicationKey">) => Promise<string>;
  snapshot: (options?: SnapshotOptions) => Promise<House>;
  refreshLights: (activeSceneId?: string, dynamic?: boolean) => Promise<House>;
};

export type LiveHueSession = HueSession & {
  /** Applies bridge events to the cached house and returns it, or null before the first read. */
  applyEvents: (events: readonly BridgeEvent[]) => House | null;
};

type SessionCache = {
  house: House;
  rooms: string;
  zones: string;
  scenes: string;
  zigbee: string;
  bridgeHome: string | undefined;
  devices: Map<string, string>;
  fetchedAt: number;
};

export function openSession(path = credentialsPath()): LiveHueSession {
  if (!existsSync(path)) {
    throw new Error("bridge is not paired; run bun src/cli.ts --human pair and press the link button");
  }
  const credentials = parseCredentials(readFileSync(path, "utf8"));
  const request = async (call: Omit<HueCall, "host" | "bridgeId" | "applicationKey">) => {
    const response = await hueRequest({
      ...call,
      host: credentials.bridgeHost,
      bridgeId: credentials.bridgeId,
      applicationKey: credentials.applicationKey,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`bridge returned HTTP ${response.status}`);
    }
    return response.body;
  };
  return createSession(credentials, request);
}

export function createSession(
  credentials: Credentials,
  request: HueSession["request"],
  now: () => number = Date.now,
): LiveHueSession {
  let cache: SessionCache | null = null;
  let inflight: Promise<House> | null = null;
  let revision = 0;
  let readers = 0;
  let journal: BridgeEvent[] = [];

  /** Runs a bridge read and returns its result with the events that arrived meanwhile, which the answer may predate. */
  async function reading<T>(work: () => Promise<T>): Promise<{ result: T; missed: BridgeEvent[] }> {
    const from = journal.length;
    readers += 1;
    try {
      const result = await work();
      return { result, missed: journal.slice(from) };
    } finally {
      readers -= 1;
      if (readers === 0) journal = [];
    }
  }

  function store(next: SessionCache): House {
    revision += 1;
    cache = { ...next, house: { ...next.house, revision } };
    return cache.house;
  }

  async function fetchAll(): Promise<House> {
    const { result, missed } = await reading(() =>
      Promise.all([
        request({ method: "GET", path: "/clip/v2/resource/room" }),
        request({ method: "GET", path: "/clip/v2/resource/zone" }),
        request({ method: "GET", path: "/clip/v2/resource/light" }),
        request({ method: "GET", path: "/clip/v2/resource/scene" }),
        request({ method: "GET", path: "/clip/v2/resource/zigbee_connectivity" }),
        readBridgeHome(request),
      ]),
    );
    const [rooms, zones, lights, scenes, zigbee, bridgeHome] = result;
    const devices = lightDevices(lights);
    const house = applyHouseEvents(parseHouse(rooms, lights, scenes, zigbee, bridgeHome, zones), missed, devices);
    return store({ house, rooms, zones, scenes, zigbee, bridgeHome, devices, fetchedAt: now() });
  }

  async function snapshot(options?: SnapshotOptions): Promise<House> {
    const fresh = options?.fresh === true;
    if (!fresh && cache !== null && now() - cache.fetchedAt < CACHE_MS) return cache.house;
    if (inflight !== null && options?.join !== false) return inflight;
    const started = fetchAll().finally(() => {
      if (inflight === started) inflight = null;
    });
    inflight = started;
    return started;
  }

  async function refreshLights(activeSceneId?: string, dynamic = false): Promise<House> {
    if (cache === null) return snapshot({ fresh: true });
    const { result: lights, missed } = await reading(() => request({ method: "GET", path: "/clip/v2/resource/light" }));
    let house = parseHouse(cache.rooms, lights, cache.scenes, cache.zigbee, cache.bridgeHome, cache.zones);
    house = keepReachable(house, cache.house);
    house = activeSceneId === undefined ? keepSceneActive(house, cache.house) : markActiveScene(house, activeSceneId, dynamic);
    return store({ ...cache, house: applyHouseEvents(house, missed, cache.devices) });
  }

  function applyEvents(events: readonly BridgeEvent[]): House | null {
    if (readers > 0) journal.push(...events);
    if (cache === null) return null;
    const house = applyHouseEvents(cache.house, events, cache.devices);
    return house === cache.house ? house : store({ ...cache, house });
  }

  return { credentials, request, snapshot, refreshLights, applyEvents };
}

/** Always asks the bridge, because another app can start or stop a stream at any time. */
export async function fetchEntertainmentAreas(session: Pick<HueSession, "request">): Promise<EntertainmentArea[]> {
  return parseEntertainmentAreas(await session.request({ method: "GET", path: "/clip/v2/resource/entertainment_configuration" }));
}

export async function fetchChannelLights(session: Pick<HueSession, "request">): Promise<Map<string, string>> {
  return parseChannelLights(await session.request({ method: "GET", path: "/clip/v2/resource/entertainment" }));
}

async function readBridgeHome(request: HueSession["request"]): Promise<string | undefined> {
  try {
    return await request({ method: "GET", path: "/clip/v2/resource/bridge_home" });
  } catch {
    return undefined;
  }
}

/** A light reread does not include Zigbee state, and events may have changed it since the last full read. */
function keepReachable(house: House, previous: House): House {
  const reachable = new Map(previous.lights.map((light) => [light.id, light.reachable]));
  return { ...house, lights: house.lights.map((light) => ({ ...light, reachable: reachable.get(light.id) ?? light.reachable })) };
}

function keepSceneActive(house: House, previous: House): House {
  const before = new Map(previous.scenes.map((scene) => [scene.id, scene]));
  return {
    ...house,
    scenes: house.scenes.map((scene) => {
      const was = before.get(scene.id);
      return was === undefined ? scene : { ...scene, active: was.active, dynamic: was.dynamic };
    }),
  };
}

function markActiveScene(house: House, sceneId: string, dynamic: boolean): House {
  const target = house.scenes.find((scene) => scene.id === sceneId);
  if (target === undefined) return house;
  return {
    ...house,
    scenes: house.scenes.map((scene) =>
      scene.roomId === target.roomId ? { ...scene, active: scene.id === sceneId, dynamic: scene.id === sceneId && dynamic } : scene,
    ),
  };
}
