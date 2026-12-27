import { z } from "zod";
import { NO_EFFECT, readActiveEffect } from "./bulb-effects.ts";
import { allocateSceneColors, type SceneColorShare } from "./scene-allocation.ts";

const resourceRefSchema = z.object({
  rid: z.string(),
  rtype: z.string(),
});

/** The bridge describes a zone in the same shape as a room. */
const roomSchema = z.object({
  id: z.string(),
  metadata: z.object({
    name: z.string(),
  }),
  children: z.array(resourceRefSchema).default([]),
  services: z.array(resourceRefSchema).default([]),
});

const xySchema = z.object({ x: z.number(), y: z.number() });

const lightSchema = z.object({
  id: z.string(),
  owner: resourceRefSchema.optional(),
  metadata: z.object({
    name: z.string(),
  }),
  on: z.object({
    on: z.boolean(),
  }),
  dimming: z
    .object({
      brightness: z.number(),
    })
    .optional(),
  color: z
    .object({
      xy: xySchema,
      gamut: z.object({ red: xySchema, green: xySchema, blue: xySchema }).optional(),
      gamut_type: z.string().optional(),
    })
    .optional(),
  gradient: z.object({}).optional(),
  effects: z.object({ effect_values: z.array(z.string()).optional(), status: z.string().optional() }).optional(),
  color_temperature: z
    .object({
      mirek: z.number().nullable().optional(),
      mirek_valid: z.boolean().optional(),
      mirek_schema: z
        .object({
          mirek_minimum: z.number(),
          mirek_maximum: z.number(),
        })
        .optional(),
    })
    .optional(),
});

const zigbeeSchema = z.object({
  owner: resourceRefSchema.optional(),
  status: z.string(),
});

const sceneSchema = z.object({
  id: z.string(),
  metadata: z.object({
    name: z.string(),
  }),
  group: resourceRefSchema,
  actions: z
    .array(
      z.object({
        action: z
          .object({
            on: z.object({ on: z.boolean() }).optional(),
            dimming: z.object({ brightness: z.number() }).optional(),
            color: z.object({ xy: z.object({ x: z.number(), y: z.number() }) }).optional(),
            color_temperature: z.object({ mirek: z.number().nullable().optional() }).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  status: z
    .object({
      active: z.string().optional(),
    })
    .optional(),
  palette: z
    .object({
      color: z
        .array(
          z.object({
            color: z.object({ xy: z.object({ x: z.number(), y: z.number() }) }),
          }),
        )
        .optional(),
    })
    .optional(),
});

const bridgeHomeSchema = z.object({
  services: z.array(resourceRefSchema).default([]),
});

const entertainmentAreaSchema = z.object({
  id: z.string(),
  metadata: z.object({
    name: z.string(),
  }),
  configuration_type: z.string(),
  status: z.string(),
  channels: z.array(z.object({ channel_id: z.number(), position: z.object({ x: z.number(), y: z.number(), z: z.number() }), members: z.array(z.object({ service: resourceRefSchema })).default([]) })),
  light_services: z.array(resourceRefSchema).default([]),
});

/** The part of a lamp that takes a stream. It names the light it draws with. */
const entertainmentServiceSchema = z.object({ id: z.string(), renderer_reference: resourceRefSchema.optional() });

const listSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    errors: z.array(z.unknown()),
    data: z.array(item),
  });

/** A light is in one room at most. A zone gathers lights from any rooms, so zones overlap rooms and each other. */
export type HouseRoom = {
  id: string;
  kind: "room" | "zone";
  name: string;
  groupedLightId: string | null;
  lightIds: string[];
};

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

export type House = {
  /** Rises with every change to the server's cached copy, so a browser can tell which of two answers is newer. */
  revision?: number;
  homeGroupedLightId: string | null;
  /** Rooms first, then zones. */
  rooms: HouseRoom[];
  lights: HouseLight[];
  scenes: HouseScene[];
};

/** Lamps the bridge can stream to together, set up in the Hue app. */
export type EntertainmentArea = {
  id: string;
  name: string;
  /** What the area was set up for, such as screen or music. */
  type: string;
  /** An app is streaming to it now. */
  active: boolean;
  /** One channel is one lamp, or one segment of a gradient lamp. Its position runs from -1 to 1 across the room. */
  channels: Array<{ id: number; position: { x: number; y: number; z: number }; serviceIds: string[] }>;
  lightIds: string[];
};

export function parseEntertainmentAreas(json: string): EntertainmentArea[] {
  return parseList(json, entertainmentAreaSchema).map((area) => ({
    id: area.id,
    name: area.metadata.name,
    type: area.configuration_type,
    active: area.status === "active",
    channels: area.channels.map(({ channel_id, position, members }) => ({ id: channel_id, position, serviceIds: members.map((member) => member.service.rid) })),
    lightIds: area.light_services.map((light) => light.rid),
  }));
}

/** Maps each entertainment service to its light. Channels name services, and their order is not the order of the lights. */
export function parseChannelLights(json: string): Map<string, string> {
  return new Map(parseList(json, entertainmentServiceSchema).flatMap(({ id, renderer_reference: light }) => (light?.rtype === "light" ? [[id, light.rid] as const] : [])));
}

export function parseHouse(
  roomsJson: string,
  lightsJson: string,
  scenesJson: string,
  zigbeeJson?: string,
  bridgeHomeJson?: string,
  zonesJson?: string,
): House {
  const rooms = parseList(roomsJson, roomSchema);
  const zones = zonesJson === undefined ? [] : parseList(zonesJson, roomSchema);
  const lights = parseList(lightsJson, lightSchema);
  const scenes = parseList(scenesJson, sceneSchema);
  const reach = zigbeeJson === undefined ? new Map<string, boolean>() : zigbeeReach(zigbeeJson);
  const homeGroupedLightId = bridgeHomeJson === undefined ? null : readHomeGroupedLightId(bridgeHomeJson);

  const houseRooms: HouseRoom[] = [...rooms.map((room) => readRoom(room, "room", lights)), ...zones.map((zone) => readRoom(zone, "zone", lights))];
  const roomNames = new Map(houseRooms.map((room) => [room.id, room.name]));
  const lightRooms = new Map(houseRooms.filter(isRoom).flatMap((room) => room.lightIds.map((id) => [id, room.name] as const)));

  const houseLights: HouseLight[] = lights.map((light) => {
    const temperature = light.color_temperature;
    const mirek = temperature?.mirek_valid === false ? null : (temperature?.mirek ?? null);
    return {
      id: light.id,
      name: light.metadata.name,
      roomName: lightRooms.get(light.id) ?? null,
      on: light.on.on,
      brightness: light.dimming?.brightness ?? null,
      color: light.color !== undefined,
      xy: light.color?.xy ?? null,
      mirek,
      mirekMin: temperature?.mirek_schema?.mirek_minimum ?? null,
      mirekMax: temperature?.mirek_schema?.mirek_maximum ?? null,
      dimmable: light.dimming !== undefined,
      capabilities: readCapability(light),
      gamut: light.color?.gamut ?? null,
      gamutType: light.color?.gamut_type ?? null,
      effects: (light.effects?.effect_values ?? []).filter((effect) => effect !== NO_EFFECT),
      activeEffect: readActiveEffect(light.effects?.status),
      reachable: light.owner === undefined ? null : (reach.get(light.owner.rid) ?? null),
    };
  });

  const houseScenes: HouseScene[] = scenes.map((scene) => {
    const allocation = allocateSceneColors({
      actions: sceneActions(scene),
      palette: (scene.palette?.color ?? []).map((entry) => entry.color.xy),
    });
    const roomName = roomNames.get(scene.group.rid) ?? null;
    return {
      id: scene.id,
      name: scene.metadata.name,
      roomId: roomName === null ? null : scene.group.rid,
      roomName,
      colors: allocation.map((entry) => entry.css),
      allocation,
      brightness: sceneBrightness(scene),
      mirek: sceneMirek(scene),
      active: scene.status?.active !== undefined && scene.status.active !== "inactive",
      hasPalette: (scene.palette?.color?.length ?? 0) >= 2,
      dynamic: scene.status?.active === "dynamic_palette",
    };
  });

  return { homeGroupedLightId, rooms: houseRooms, lights: houseLights, scenes: houseScenes };
}

function readCapability(light: z.infer<typeof lightSchema>): LightCapability {
  if (light.gradient !== undefined) return "gradient";
  if (light.color !== undefined) return "color";
  if (light.color_temperature?.mirek_schema !== undefined) return "white_ambiance";
  return light.dimming !== undefined ? "dimmable" : "switch";
}

/** A child is a device, which stands for every light it owns, or one light. */
function readRoom(room: z.infer<typeof roomSchema>, kind: HouseRoom["kind"], lights: ReadonlyArray<z.infer<typeof lightSchema>>): HouseRoom {
  const children = new Set(room.children.map((child) => `${child.rtype}:${child.rid}`));
  return {
    id: room.id,
    kind,
    name: room.metadata.name,
    groupedLightId: room.services.find((service) => service.rtype === "grouped_light")?.rid ?? null,
    lightIds: lights
      .filter((light) => children.has(`light:${light.id}`) || (light.owner !== undefined && children.has(`${light.owner.rtype}:${light.owner.rid}`)))
      .map((light) => light.id),
  };
}

export function isRoom(room: Pick<HouseRoom, "kind">): boolean {
  return room.kind === "room";
}

/** Maps each light id to the device that owns it, because Zigbee events name the device. */
export function lightDevices(lightsJson: string): Map<string, string> {
  return new Map(parseList(lightsJson, lightSchema).flatMap((light) => (light.owner === undefined ? [] : [[light.id, light.owner.rid] as const])));
}

function readHomeGroupedLightId(bridgeHomeJson: string): string | null {
  for (const home of parseList(bridgeHomeJson, bridgeHomeSchema)) {
    const grouped = home.services.find((service) => service.rtype === "grouped_light");
    if (grouped !== undefined) return grouped.rid;
  }
  return null;
}

type Named = { id: string; name: string };
type Place<Kind extends string> = Named & { kind: Kind };

/** Takes any house, whole or only the part a client keeps, and gives back the room as it is in there. */
export function resolveRoom<Room extends Place<HouseRoom["kind"]>>(query: string, house: { rooms: readonly Room[] }): Room {
  return resolvePlace(query, house.rooms, ["room", "zone"], "room");
}

/**
 * Finds a place by its id, its name, or a part of its name. The kinds come in order, so "living" still means the Living room
 * when a zone is named Living + Dining.
 */
export function resolvePlace<Kind extends string, P extends Place<Kind>>(query: string, places: readonly P[], kinds: readonly Kind[], noun: string): P {
  const byId = places.find((place) => place.id === query);
  if (byId !== undefined) return byId;
  const needle = normalize(query);
  const matches = [(name: string) => normalize(name) === needle, (name: string) => normalize(name).includes(needle)];
  const pools = matches.flatMap((fits) => kinds.map((kind) => places.filter((place) => place.kind === kind && fits(place.name))));
  return resolveNamed(query, pools.find((pool) => pool.length > 0) ?? places, noun);
}

export function resolveScene<Scene extends Named & Pick<HouseScene, "roomId">>(query: string, house: { scenes: readonly Scene[] }, room: Named | null): Scene {
  const pool = room === null ? house.scenes : house.scenes.filter((scene) => scene.roomId === room.id);
  return resolveNamed(query, pool, "scene");
}

export type LampTarget = Named & { kind: "light" | HouseRoom["kind"]; lights: HouseLight[] };

/** One light, or the lights of a room or a zone, by id or by name. A light comes first when both have the name. */
export function resolveLamps(query: string, house: Pick<House, "lights" | "rooms">): LampTarget {
  const lights = house.lights.map((light): LampTarget => ({ id: light.id, name: light.name, kind: "light", lights: [light] }));
  const rooms = house.rooms.map(({ id, name, kind, lightIds }): LampTarget => ({ id, name, kind, lights: house.lights.filter((light) => lightIds.includes(light.id)) }));
  const byId = [...lights, ...rooms].find((target) => target.id === query);
  if (byId !== undefined) return byId;
  const needle = normalize(query);
  const isNamed = ({ name }: Named) => normalize(name) === needle;
  const isLike = ({ name }: Named) => normalize(name).includes(needle);
  if (lights.some(isNamed)) return resolveNamed(query, lights, "light");
  if (rooms.some(isNamed) || (rooms.some(isLike) && !lights.some(isLike))) return resolveRoom(query, { rooms: rooms.filter(isRoomTarget) });
  return resolveNamed(query, [...lights, ...rooms], "light or room");
}

type RoomTarget = LampTarget & Pick<HouseRoom, "kind">;

function isRoomTarget(target: LampTarget): target is RoomTarget {
  return target.kind !== "light";
}

export function resolveEntertainmentArea(query: string, areas: readonly EntertainmentArea[]): EntertainmentArea {
  return areas.find((area) => area.id === query) ?? resolveNamed(query, areas, "entertainment area");
}

function resolveNamed<T extends { name: string }>(query: string, items: readonly T[], kind: string): T {
  const needle = normalize(query);
  const exact = items.filter((item) => normalize(item.name) === needle);
  if (exact.length === 1 && exact[0] !== undefined) return exact[0];
  if (exact.length > 1) throw new Error(`several ${kind}s are named ${query}`);
  const partial = items.filter((item) => normalize(item.name).includes(needle));
  if (partial.length === 1 && partial[0] !== undefined) return partial[0];
  if (partial.length > 1) {
    throw new Error(`${query} matches several ${kind}s: ${partial.map((item) => item.name).join(", ")}`);
  }
  throw new Error(`no ${kind} matches ${query}`);
}

export function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function sceneActions(scene: z.infer<typeof sceneSchema>) {
  return (scene.actions ?? []).flatMap((row) => {
    const action = row.action;
    if (action === undefined) return [];
    const mirek = action.color_temperature?.mirek;
    const sample: {
      on: boolean;
      brightness: number;
      xy?: { x: number; y: number };
      mirek?: number;
    } = {
      on: action.on?.on !== false,
      brightness: action.dimming?.brightness ?? 100,
    };
    if (action.color?.xy !== undefined) sample.xy = action.color.xy;
    if (mirek !== undefined && mirek !== null) sample.mirek = mirek;
    return [sample];
  });
}

function sceneBrightness(scene: z.infer<typeof sceneSchema>): number | null {
  const values: number[] = [];
  for (const row of scene.actions ?? []) {
    const action = row.action;
    if (action === undefined || action.on?.on === false) continue;
    if (action.dimming?.brightness !== undefined) values.push(action.dimming.brightness);
  }
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sceneMirek(scene: z.infer<typeof sceneSchema>): number | null {
  for (const row of scene.actions ?? []) {
    const action = row.action;
    if (action === undefined || action.on?.on === false) continue;
    const mirek = action.color_temperature?.mirek;
    if (mirek !== undefined && mirek !== null) return mirek;
  }
  return null;
}

function zigbeeReach(text: string): Map<string, boolean> {
  const reach = new Map<string, boolean>();
  for (const row of parseList(text, zigbeeSchema)) {
    if (row.owner?.rtype !== "device") continue;
    reach.set(row.owner.rid, row.status === "connected");
  }
  return reach;
}

function parseList<T>(text: string, item: z.ZodType<T>): T[] {
  const parsed: unknown = JSON.parse(text);
  const list = listSchema(item).parse(parsed);
  if (list.errors.length > 0) throw new Error("bridge returned resource errors");
  return list.data;
}
