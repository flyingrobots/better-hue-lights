import type { EffectEngine } from "../../src/effect-engine.ts";
import type { Entertainment } from "../../src/entertainment.ts";
import type { Floorplan } from "../../src/floorplan.ts";
import { createSession, type LiveHueSession } from "../../src/hue-session.ts";
import { wireLamps, type LampOwner } from "../../src/lamp-owner.ts";
import type { PatternLibrary } from "../../src/pattern-library.ts";
import type { SignalRunner } from "../../src/signal.ts";
import type { SpatialEngine } from "../../src/spatial-engine.ts";
import type { PatternRecipe } from "../../src/spatial-recipes.ts";
import { createClock, type ManualClock } from "./clock.ts";
import { memoryPatterns } from "./recipes.ts";

export const MIXED_AREA = "5d0c1f3a-6b2e-4c47-9a18-3e7f20b4d601";
export const LIVING_AREA = "b7e42c90-1d5f-4e83-8c26-94a0f1d37e02";

type Lamp = { on: boolean; brightness?: number; xy?: { x: number; y: number }; mirek?: number; effect?: string };
type Write = { at: number; id: string; body: Record<string, unknown> };
export type BridgeOptions = {
  /** Left out, only the mixed area exists, which covers no room exactly. */
  areas?: string[];
  /** Areas another app is streaming to. */
  busy?: string[];
  silent?: string[];
  /** Light patterns that are saved already. The library does not check them, as if somebody had edited the file. */
  recipes?: PatternRecipe[];
  failLink?: boolean;
  failStop?: boolean;
  /** How long the bridge takes to answer a light write. */
  writeMs?: number;
};

const AREAS: Record<string, { name: string; channels: Array<[channel: number, light: string, x: number, y: number]> }> = {
  [MIXED_AREA]: { name: "Music area", channels: [[0, "lamp-d", -0.9, 0.4], [1, "lamp-a", 0.8, -0.6]] },
  [LIVING_AREA]: { name: "Living area", channels: [[0, "lamp-c", -1, 0], [2, "lamp-b", 0, 0.5], [3, "lamp-a", 1, 0], [4, "lamp-a", 1, 1]] },
};

/** What the lamps can run by themselves. The two others have no effects. */
const BULB_EFFECTS: Record<string, readonly string[]> = { "lamp-a": ["candle", "fire", "prism"], "lamp-c": ["candle"], "lamp-d": ["candle", "sparkle"] };
/** The level a lamp goes to when an effect starts without a brightness, seen on a real bridge. */
const EFFECT_LEVEL = 33;

export type SpatialRig = {
  clock: ManualClock;
  session: LiveHueSession;
  /** The engines, and the owner that everything outside them has to use. */
  engine: SpatialEngine;
  effects: EffectEngine;
  entertainment: Entertainment;
  signals: SignalRunner;
  owner: LampOwner;
  patterns: PatternLibrary;
  lamps: Record<string, Lamp>;
  /** Everything that reached the bridge or the ports, in order. */
  log: string[];
  writes: Write[];
  packets: Array<{ at: number; packet: Buffer }>;
  plan: () => Floorplan | null;
  drop: (reason: string) => void;
  failWrites: (fail: boolean) => void;
  failReads: (fail: boolean) => void;
  /** Lamps, groups and scenes, by id, whose writes the bridge takes with a warning, or refuses. Neither changes a lamp. */
  trouble: Record<string, "warns" | "refuses">;
};

/** Living room: two color lamps, a white lamp that is off, and a plug. Kitchen: one lamp. A zone reaches into both rooms. */
export function createSpatialRig(options: BridgeOptions = {}): SpatialRig {
  const clock = createClock();
  const log: string[] = [];
  const writes: Write[] = [];
  const packets: Array<{ at: number; packet: Buffer }> = [];
  const lamps: Record<string, Lamp> = {
    "lamp-a": { on: true, brightness: 70, xy: { x: 0.5, y: 0.4 } },
    "lamp-b": { on: true, brightness: 40, xy: { x: 0.45, y: 0.41 }, mirek: 370 },
    "lamp-c": { on: false, brightness: 25 },
    "plug-p": { on: true },
    "lamp-d": { on: false, brightness: 90, xy: { x: 0.2, y: 0.1 } },
  };
  const active = new Set(options.busy ?? []);
  const areaIds = options.areas ?? [MIXED_AREA];
  let failing = false;
  let deaf = false;
  const trouble: SpatialRig["trouble"] = {};
  let plan: Floorplan | null = null;
  let drop = (_reason: string): void => undefined;

  const list = (data: unknown[]): string => JSON.stringify({ errors: [], data });
  const ref = (rid: string, rtype: string) => ({ rid, rtype });
  const room = (id: string, name: string, lights: string[]) => ({ id, metadata: { name }, children: lights.map((light) => ref(light, "light")), services: [ref(`group-${id}`, "grouped_light")] });
  const groups: Record<string, string[]> = {
    "group-room-living": ["lamp-a", "lamp-b", "lamp-c", "plug-p"],
    "group-room-kitchen": ["lamp-d"],
    "group-zone-both": ["lamp-a", "lamp-b", "lamp-d"],
    "group-home": Object.keys(lamps),
  };
  const reads: Record<string, () => string> = {
    room: () => list([room("room-living", "Living room", groups["group-room-living"]!), room("room-kitchen", "Kitchen", groups["group-room-kitchen"]!)]),
    zone: () => list([room("zone-both", "Both", groups["group-zone-both"]!)]),
    bridge_home: () => list([{ services: [ref("group-home", "grouped_light")] }]),
    light: () =>
      list(
        Object.entries(lamps).map(([id, { on, brightness, xy, mirek, effect }]) => ({
          id,
          owner: ref(`device-${id}`, "device"),
          metadata: { name: `The ${id}` },
          on: { on },
          ...(brightness === undefined ? {} : { dimming: { brightness } }),
          ...(xy === undefined ? {} : { color: { xy }, color_temperature: { mirek: mirek ?? null, mirek_valid: mirek !== undefined, mirek_schema: { mirek_minimum: 153, mirek_maximum: 500 } } }),
          ...(BULB_EFFECTS[id] === undefined ? {} : { effects: { effect_values: ["no_effect", ...BULB_EFFECTS[id]], status: effect ?? "no_effect" } }),
        })),
      ),
    scene: () => list([{ id: "scene-1", metadata: { name: "Relax" }, group: ref("room-living", "room") }]),
    zigbee_connectivity: () => list(Object.keys(lamps).map((id) => ({ owner: ref(`device-${id}`, "device"), status: options.silent?.includes(id) === true ? "connectivity_issue" : "connected" }))),
    entertainment: () => list(Object.keys(lamps).map((id) => ({ id: `ent-${id}`, renderer_reference: ref(id, "light") }))),
    entertainment_configuration: () =>
      list(
        areaIds.map((id) => ({
          id,
          metadata: { name: AREAS[id]!.name },
          configuration_type: "music",
          status: active.has(id) ? "active" : "inactive",
          channels: AREAS[id]!.channels.map(([channel_id, light, x, y]) => ({ channel_id, position: { x, y, z: 0.3 }, members: [{ service: ref(`ent-${light}`, "entertainment"), index: 0 }] })),
          light_services: [...new Set(AREAS[id]!.channels.map(([, light]) => light))].map((light) => ref(light, "light")),
        })),
      ),
  };

  /** As a real bridge does it: a color or a white ends an effect, and an effect that comes with one wins. Power and brightness do neither. */
  function applyEffect(id: string, lamp: Lamp, body: Record<string, any>): boolean {
    const effect = body.effects?.effect;
    if (effect === "no_effect" || (effect === undefined && (body.color ?? body.color_temperature) !== undefined)) delete lamp.effect;
    if (effect === undefined || effect === "no_effect") return false;
    if (BULB_EFFECTS[id]?.includes(effect) !== true) throw new Error("bridge returned HTTP 400");
    lamp.effect = effect;
    if (body.dimming === undefined) lamp.brightness = EFFECT_LEVEL;
    if (lamp.xy !== undefined) lamp.xy = { x: 0.57, y: 0.39 };
    delete lamp.mirek;
    return true;
  }

  function applyWrite(id: string, body: Record<string, any>): void {
    const lamp = lamps[id];
    if (lamp === undefined) return;
    const glows = applyEffect(id, lamp, body);
    if (body.on !== undefined) lamp.on = body.on.on;
    // A lamp takes no notice of what it cannot do.
    if (body.dimming !== undefined && lamp.brightness !== undefined) lamp.brightness = body.dimming.brightness;
    if (lamp.xy === undefined || glows) return;
    if (body.color !== undefined) {
      lamp.xy = body.color.xy;
      delete lamp.mirek;
    }
    if (body.color_temperature !== undefined) {
      lamp.mirek = body.color_temperature.mirek;
      // The bridge reports the xy of a white too.
      lamp.xy = { x: 0.45, y: 0.41 };
    }
  }

  const session = createSession({ bridgeHost: "bridge.example", bridgeId: "001788FFFE123456", applicationKey: "app-key", clientKey: "00112233445566778899aabbccddeeff" }, async (call) => {
    const [kind = "", id = ""] = call.path.replace("/clip/v2/resource/", "").split("/");
    if (call.method === "GET") {
      if (deaf) throw new Error("bridge returned HTTP 503");
      if (kind === "light") log.push("read lights");
      return reads[kind]?.() ?? list([]);
    }
    const body = JSON.parse(call.body ?? "{}") as Record<string, any>;
    if (kind === "entertainment_configuration") {
      log.push(`${body.action} ${AREAS[id]?.name}`);
      if (body.action === "stop" && options.failStop === true) throw new Error("bridge returned HTTP 503");
      if (body.action === "start") active.add(id);
      else active.delete(id);
      return list([]);
    }
    log.push(`write ${id}`);
    writes.push({ at: clock.now(), id, body });
    if (options.writeMs !== undefined) await new Promise<void>((resolve) => clock.setTimer(resolve, options.writeMs!));
    if (failing || trouble[id] === "refuses") throw new Error("bridge returned HTTP 503");
    if (trouble[id] === "warns") return JSON.stringify({ errors: [{ description: `${id} may not have followed` }], data: [] });
    for (const lamp of groups[id] ?? [id]) applyWrite(lamp, body);
    return list([]);
  });

  const patterns = memoryPatterns(options.recipes);
  const { spatial: engine, effects, entertainment, signals, owner } = wireLamps({
    now: clock.now,
    setTimer: clock.setTimer,
    log: (line) => void log.push(line),
    seed: () => 7,
    openLink: async (_target, onClosed) => {
      if (options.failLink === true) throw new Error("The DTLS handshake timed out");
      drop = onClosed;
      return { send: (packet) => packets.push({ at: clock.now(), packet }), close: async () => void log.push("link closed") };
    },
    recipes: () => patterns.list(),
    floorplan: {
      read: async () => plan,
      write: async (next) => {
        plan = next;
      },
    },
  });
  return {
    clock, session, engine, effects, entertainment, signals, owner, patterns, lamps, trouble, log, writes, packets,
    plan: () => plan,
    drop: (reason) => drop(reason),
    failWrites: (fail) => {
      failing = fail;
    },
    failReads: (fail) => {
      deaf = fail;
    },
  };
}
