import { z } from "zod";
import { floorplanPath } from "./config-dir.ts";
import { resolvePlace, type EntertainmentArea, type House, type HouseLight, type HouseRoom } from "./house.ts";
import { jsonFile, type JsonFile } from "./json-file.ts";
import type { Point } from "./spatial-shaders.ts";

const axis = z.number().min(-1).max(1);

export const positionsSchema = z.record(z.string().min(1), z.object({ x: axis, y: axis }));
const floorplanSchema = z.record(z.string().min(1), positionsSchema);

/** Moved dots by dot id, for each stage id. A dot that was never moved is not in it. */
export type Floorplan = z.infer<typeof floorplanSchema>;

/** One dot: a lamp, or one segment of a gradient lamp. */
export type StagePoint = Point & {
  /** The light's id, then `light:1` and so on for its further segments. */
  id: string;
  name: string;
  /** Null when the bridge does not say which light a channel belongs to. */
  lightId: string | null;
  /** Null when the lamp gets light writes and not a stream. */
  channelId: number | null;
  reachable: boolean | null;
};

/** A set of lamps that a pattern can cross: an entertainment area, a room, or a zone. */
export type Stage = {
  id: string;
  kind: "area" | HouseRoom["kind"];
  name: string;
  /** `stream` is 50 frames a second to an entertainment area. `writes` is one lamp at a time. */
  mode: "stream" | "writes";
  areaId: string | null;
  points: StagePoint[];
  /** Every light a pattern here changes. */
  lightIds: string[];
  /** Some of its dots have been moved from where they start. */
  moved: boolean;
};

export function fileFloorplan(path = floorplanPath()): JsonFile<Floorplan> {
  return jsonFile(path, floorplanSchema);
}

/** `channelLights` names the light behind each entertainment service. */
export function buildStages(house: House, areas: readonly EntertainmentArea[], channelLights: ReadonlyMap<string, string>, plan: Floorplan): Stage[] {
  const lights = new Map(house.lights.map((light) => [light.id, light]));
  const place = (id: string, points: StagePoint[]): Pick<Stage, "points" | "moved"> => {
    const moves = plan[id] ?? {};
    return { points: points.map((point) => ({ ...point, ...moves[point.id] })), moved: points.some((point) => moves[point.id] !== undefined) };
  };
  const areaStages = areas.map((area): Stage => ({
    id: area.id, kind: "area", name: area.name, mode: "stream", areaId: area.id, lightIds: area.lightIds,
    ...place(area.id, channelPoints(area, channelLights, lights)),
  }));
  const roomStages = house.rooms.map((room): Stage => {
    const lamps = room.lightIds.flatMap((id) => lights.get(id) ?? []).filter((light) => light.dimmable);
    const lightIds = lamps.map((light) => light.id);
    // An area with a lamp too many would change another room, so only an exact match streams.
    const area = areas.find((candidate) => sameIds(candidate.lightIds, lightIds));
    return {
      id: room.id, kind: room.kind, name: room.name, mode: area === undefined ? "writes" : "stream", areaId: area?.id ?? null, lightIds,
      ...place(room.id, area === undefined ? spread(lamps) : channelPoints(area, channelLights, lights)),
    };
  });
  return [...areaStages, ...roomStages].filter((stage) => stage.points.length > 0);
}

function channelPoints(area: EntertainmentArea, channelLights: ReadonlyMap<string, string>, lights: ReadonlyMap<string, HouseLight>): StagePoint[] {
  const segments = new Map<string, number>();
  return area.channels.map(({ id, position, serviceIds }): StagePoint => {
    const lightId = serviceIds.map((service) => channelLights.get(service)).find((light) => light !== undefined) ?? null;
    const at = { x: position.x, y: position.y, channelId: id };
    if (lightId === null) return { ...at, id: `channel:${id}`, name: `Channel ${id}`, lightId, reachable: null };
    const segment = segments.get(lightId) ?? 0;
    segments.set(lightId, segment + 1);
    const light = lights.get(lightId);
    const name = light?.name ?? `Channel ${id}`;
    return { ...at, id: segment === 0 ? lightId : `${lightId}:${segment}`, name: segment === 0 ? name : `${name} ${segment + 1}`, lightId, reachable: light?.reachable ?? null };
  });
}

/** A room comes before a zone and an area with the same name, because people name rooms. */
export function resolveStage<S extends Pick<Stage, "id" | "name" | "kind">>(query: string, stages: readonly S[]): S {
  return resolvePlace(query, stages, ["room", "zone", "area"], "room or entertainment area");
}

/** Where a room's lamps start, since the bridge only knows places in an area: from left to right, and in two rows. */
function spread(lamps: readonly HouseLight[]): StagePoint[] {
  return lamps.map((light, index) => ({
    id: light.id,
    name: light.name,
    lightId: light.id,
    channelId: null,
    x: lamps.length === 1 ? 0 : round(-0.8 + (1.6 * index) / (lamps.length - 1)),
    y: lamps.length === 1 ? 0 : index % 2 === 0 ? 0.35 : -0.35,
    reachable: light.reachable,
  }));
}

function round(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  const ids = new Set(a);
  return ids.size === new Set(b).size && b.every((id) => ids.has(id));
}
