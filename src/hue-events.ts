import { z } from "zod";
import { readActiveEffect } from "./bulb-effects.ts";

/** A change the bridge reported, reduced to what the house cares about. */
export type BridgeEvent =
  | { kind: "light"; id: string; on?: boolean; brightness?: number; xy?: { x: number; y: number }; mirek?: number | null; activeEffect?: string | null }
  | { kind: "grouped_light"; id: string; on?: boolean; brightness?: number }
  | { kind: "scene"; id: string; active: boolean; dynamic: boolean }
  | { kind: "zigbee"; deviceId: string; reachable: boolean }
  /** Something was added, removed, renamed, or edited, or could not be read. Only a full reread covers it. */
  | { kind: "structure" };

export type StreamHandlers = {
  onOpen: () => void;
  onText: (text: string) => void;
  /** Called once, when the stream ends for any reason, including never having opened. */
  onClose: (reason: string) => void;
};

export type BridgeEventHandlers = {
  /** Runs on every connection. Events sent while the stream was down are lost, so the caller rereads the bridge here. */
  onConnected: () => void;
  onEvents: (events: BridgeEvent[]) => void;
};

export type SubscriptionPorts = {
  open: (handlers: StreamHandlers) => () => void;
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  log: (message: string) => void;
};

const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 30_000;
/** A stream that lasts this long counts as healthy, so the next drop retries quickly again. */
const HEALTHY_MS = 30_000;

/** Structural resources. Adding, deleting, or editing one changes more than a light's state. */
const HOUSE_TYPES = new Set(["light", "grouped_light", "scene", "room", "zone", "device", "zigbee_connectivity", "bridge_home"]);

const envelopeSchema = z.array(
  z.object({
    type: z.string(),
    data: z.array(z.looseObject({ id: z.string(), type: z.string() })).default([]),
  }),
);
const on = z.object({ on: z.boolean() }).optional();
const dimming = z.object({ brightness: z.number() }).optional();
const lightUpdate = z.object({
  id: z.string(),
  on,
  dimming,
  color: z.object({ xy: z.object({ x: z.number(), y: z.number() }) }).optional(),
  color_temperature: z.object({ mirek: z.number().nullable().optional(), mirek_valid: z.boolean().optional() }).optional(),
  effects: z.object({ status: z.string().optional() }).optional(),
});
const groupUpdate = z.object({ id: z.string(), on, dimming });
const sceneUpdate = z.object({ id: z.string(), status: z.object({ active: z.string().optional() }).optional() });
const zigbeeUpdate = z.object({ owner: z.object({ rid: z.string() }), status: z.string().optional() });

/** Reads Server-Sent Events text in whatever pieces it arrives, and returns the data of each finished event. */
export function createSseReader(): (text: string) => string[] {
  let rest = "";
  let data: string[] = [];
  return (text) => {
    const done: string[] = [];
    const lines = (rest + text).split("\n");
    rest = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (line.startsWith("data:")) data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
      else if (line === "" && data.length > 0) {
        done.push(data.join("\n"));
        data = [];
      }
    }
    return done;
  };
}

export function parseBridgeEvents(text: string): BridgeEvent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [{ kind: "structure" }];
  }
  const envelope = envelopeSchema.safeParse(parsed);
  if (!envelope.success) return [{ kind: "structure" }];
  return envelope.data.flatMap((message) =>
    message.data.flatMap((item): BridgeEvent[] => {
      if (!HOUSE_TYPES.has(item.type)) return [];
      if (message.type === "update") return readUpdate(item);
      return message.type === "add" || message.type === "delete" ? [{ kind: "structure" }] : [];
    }),
  );
}

function readUpdate(item: { type: string; [field: string]: unknown }): BridgeEvent[] {
  switch (item.type) {
    case "light":
      return "metadata" in item ? [{ kind: "structure" }] : readLight(item);
    case "grouped_light":
      return readGroup(item);
    case "scene":
      return "metadata" in item || "actions" in item || "palette" in item ? [{ kind: "structure" }] : readScene(item);
    case "zigbee_connectivity":
      return readZigbee(item);
    case "room":
    case "zone":
      return [{ kind: "structure" }];
    default:
      // A renamed device or bridge does not change a light's name, room, or state.
      return [];
  }
}

function readLight(item: unknown): BridgeEvent[] {
  const read = lightUpdate.safeParse(item);
  if (!read.success) return [{ kind: "structure" }];
  const light = read.data;
  const event: BridgeEvent & { kind: "light" } = { kind: "light", id: light.id };
  if (light.on !== undefined) event.on = light.on.on;
  if (light.dimming !== undefined) event.brightness = light.dimming.brightness;
  if (light.color !== undefined) event.xy = light.color.xy;
  const white = light.color_temperature;
  if (white?.mirek_valid === false) event.mirek = null;
  else if (white?.mirek !== undefined) event.mirek = white.mirek;
  if (light.effects?.status !== undefined) event.activeEffect = readActiveEffect(light.effects.status);
  return Object.keys(event).length > 2 ? [event] : [];
}

function readGroup(item: unknown): BridgeEvent[] {
  const read = groupUpdate.safeParse(item);
  if (!read.success) return [{ kind: "structure" }];
  const event: BridgeEvent & { kind: "grouped_light" } = { kind: "grouped_light", id: read.data.id };
  if (read.data.on !== undefined) event.on = read.data.on.on;
  if (read.data.dimming !== undefined) event.brightness = read.data.dimming.brightness;
  return Object.keys(event).length > 2 ? [event] : [];
}

function readScene(item: unknown): BridgeEvent[] {
  const read = sceneUpdate.safeParse(item);
  if (!read.success) return [{ kind: "structure" }];
  const active = read.data.status?.active;
  return active === undefined ? [] : [{ kind: "scene", id: read.data.id, active: active !== "inactive", dynamic: active === "dynamic_palette" }];
}

function readZigbee(item: unknown): BridgeEvent[] {
  const read = zigbeeUpdate.safeParse(item);
  if (!read.success) return [{ kind: "structure" }];
  const { owner, status } = read.data;
  return status === undefined ? [] : [{ kind: "zigbee", deviceId: owner.rid, reachable: status === "connected" }];
}

/** Keeps one event stream open to the bridge, waiting 1 to 30 seconds between attempts. Returns a function that stops it. */
export function subscribeBridgeEvents(ports: SubscriptionPorts, handlers: BridgeEventHandlers): () => void {
  let stopped = false;
  let retryMs = FIRST_RETRY_MS;
  let closeStream: () => void = () => undefined;
  let stopTimer: () => void = () => undefined;

  function connect(): void {
    const read = createSseReader();
    let openedAt: number | null = null;
    closeStream = ports.open({
      onOpen: () => {
        openedAt = ports.now();
        ports.log("bridge event stream connected");
        handlers.onConnected();
      },
      onText: (text) => {
        const events = read(text).flatMap(parseBridgeEvents);
        if (events.length > 0) handlers.onEvents(events);
      },
      onClose: (reason) => {
        if (stopped) return;
        if (openedAt !== null && ports.now() - openedAt >= HEALTHY_MS) retryMs = FIRST_RETRY_MS;
        ports.log(`bridge event stream closed (${reason}); retrying in ${retryMs / 1000}s`);
        stopTimer = ports.setTimer(connect, retryMs);
        retryMs = Math.min(LAST_RETRY_MS, retryMs * 2);
      },
    });
  }

  connect();
  return () => {
    stopped = true;
    stopTimer();
    closeStream();
  };
}
