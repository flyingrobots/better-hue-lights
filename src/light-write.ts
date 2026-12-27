import { z } from "zod";
import { effectPatch, effectToRestore, NO_EFFECT, takesEffect } from "./bulb-effects.ts";
import { clipWarnings } from "./clip-result.ts";
import { fadeSchema } from "./fade.ts";
import type { House, HouseLight, HouseRoom } from "./house.ts";
import type { HueSession } from "./hue-session.ts";

/** What a change takes when nobody names a time. */
const USUAL_MS = 400;

/** One of the light's own effects, or `no_effect` to end it. */
const effectSchema = z.string().trim().min(1).max(64);

export const lightPatchSchema = z
  .object({
    on: z.boolean().optional(),
    brightness: z.number().min(0).max(100).optional(),
    mirek: z.number().int().min(153).max(500).optional(),
    xy: z
      .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
      })
      .optional(),
    effect: effectSchema.optional(),
    durationMs: fadeSchema.optional(),
  })
  .refine((patch) => patch.on !== undefined || patch.brightness !== undefined || patch.mirek !== undefined || patch.xy !== undefined || patch.effect !== undefined, {
    message: "name at least one of on, brightness, mirek, xy, or effect",
  })
  // The bridge would take both, show the effect and lose the color.
  .refine((patch) => patch.effect === undefined || patch.effect === NO_EFFECT || (patch.mirek === undefined && patch.xy === undefined), {
    message: "an effect brings its own color, so name it without mirek and xy",
  });

export const roomEffectSchema = z.object({ effect: effectSchema });

export const roomPatchSchema = z
  .object({
    on: z.boolean().optional(),
    brightness: z.number().min(0).max(100).optional(),
    mirek: z.number().int().min(153).max(500).optional(),
    xy: z
      .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
      })
      .optional(),
    durationMs: fadeSchema.optional(),
  })
  .refine((patch) => patch.on !== undefined || patch.brightness !== undefined || patch.mirek !== undefined || patch.xy !== undefined, {
    message: "name at least one of on, brightness, mirek, or xy",
  })
  .refine((patch) => patch.mirek === undefined || patch.xy === undefined, {
    message: "name mirek or xy, not both",
  });

export const lightSnapshotSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]+$/),
  on: z.boolean(),
  brightness: z.number().min(0).max(100).nullable(),
  mirek: z.number().nullable(),
  xy: z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
    })
    .nullable(),
  color: z.boolean(),
  /** Left out by a page that remembered the room before lamps had effects. */
  activeEffect: effectSchema.nullable().optional(),
});

export const roomRestoreSchema = z.object({
  lights: z.array(lightSnapshotSchema),
  durationMs: fadeSchema.optional(),
});

export const sceneRecallSchema = z.object({
  /** True lets the bridge move the lamps through the scene's palette by itself. */
  dynamic: z.boolean().optional(),
  durationMs: fadeSchema.optional(),
});

export type LightPatch = z.infer<typeof lightPatchSchema>;
export type RoomPatch = z.infer<typeof roomPatchSchema>;
export type LightSnapshot = z.infer<typeof lightSnapshotSchema>;
export type RoomRestore = z.infer<typeof roomRestoreSchema>;

/** `effects` are the ones the light has. One that began after the snapshot has to end. */
export function restorePatch(light: LightSnapshot, effects: readonly string[] = []): LightPatch {
  if (!light.on) return { on: false };
  const patch: LightPatch = { on: true };
  if (light.brightness !== null) patch.brightness = light.brightness;
  const { activeEffect = null } = light;
  // The effect brings its own color.
  if (activeEffect !== null) return { ...patch, effect: activeEffect };
  // The bridge reports xy in white mode too, so a usable mirek decides the mode.
  if (light.mirek !== null && Number.isInteger(light.mirek) && light.mirek >= 153 && light.mirek <= 500) patch.mirek = light.mirek;
  else if (light.color && light.xy !== null) patch.xy = { x: light.xy.x, y: light.xy.y };
  const effect = effectToRestore({ activeEffect }, { effects }, patch.mirek !== undefined || patch.xy !== undefined);
  if (effect !== undefined) patch.effect = effect;
  return patch;
}

export async function writeLight(session: HueSession, lightId: string, patch: LightPatch): Promise<string[]> {
  const body: Record<string, unknown> = { dynamics: { duration: patch.durationMs ?? USUAL_MS } };
  if (patch.on !== undefined) body.on = { on: patch.on };
  if (patch.brightness !== undefined) {
    body.dimming = { brightness: patch.brightness };
    if (patch.on === undefined && patch.brightness > 0) body.on = { on: true };
  }
  if (patch.mirek !== undefined) body.color_temperature = { mirek: patch.mirek };
  if (patch.xy !== undefined) body.color = { xy: patch.xy };
  if (patch.effect !== undefined) body.effects = { effect: patch.effect };
  const response = await session.request({
    method: "PUT",
    path: `/clip/v2/resource/light/${lightId}`,
    body: JSON.stringify(body),
  });
  return clipWarnings(response);
}

export type GroupedLightPatch = {
  on?: boolean | undefined;
  brightness?: number | undefined;
  mirek?: number | undefined;
  xy?: { x: number; y: number } | undefined;
  durationMs?: number | undefined;
};

/** The one place that builds a write to a room, a zone or the home. */
export async function writeGroupedLight(session: HueSession, groupedLightId: string, patch: GroupedLightPatch): Promise<string[]> {
  const body: Record<string, unknown> = { dynamics: { duration: patch.durationMs ?? USUAL_MS } };
  if (patch.on !== undefined) body.on = { on: patch.on };
  if (patch.brightness !== undefined) body.dimming = { brightness: patch.brightness };
  if (patch.mirek !== undefined) body.color_temperature = { mirek: patch.mirek };
  if (patch.xy !== undefined) body.color = { xy: patch.xy };
  const response = await session.request({
    method: "PUT",
    path: `/clip/v2/resource/grouped_light/${groupedLightId}`,
    body: JSON.stringify(body),
  });
  return clipWarnings(response);
}

/** Throws for a room that the bridge cannot switch as one. */
export function groupOf(room: HouseRoom): string {
  if (room.groupedLightId === null) throw new Error(`room ${room.name} has no grouped light`);
  return room.groupedLightId;
}

function roomById(house: House, roomId: string): HouseRoom {
  const room = house.rooms.find((candidate) => candidate.id === roomId);
  if (room === undefined) throw new Error("no room matches that id");
  return room;
}

/** Throws when the light cannot run the effect. The bridge would refuse it too, but without saying why. */
export function requireEffect(light: HouseLight, effect: string): void {
  if (effect === NO_EFFECT || takesEffect(light, effect)) return;
  throw new Error(light.effects.length === 0 ? `${light.name} has no effects of its own` : `${light.name} does not have the ${effect} effect; it has ${light.effects.join(", ")}`);
}

/** The lamps of a room that an effect is for. Throws when there are none. */
export function lampsForEffect(house: House, roomId: string, effect: string): HouseLight[] {
  const room = roomById(house, roomId);
  const lamps = house.lights.filter((light) => room.lightIds.includes(light.id) && takesEffect(light, effect));
  if (lamps.length === 0) throw new Error(effect === NO_EFFECT ? `no lamp in ${room.name} has effects of its own` : `no lamp in ${room.name} has the ${effect} effect`);
  return lamps;
}

/** Each lamp gets its own write, because the bridge's API has no effect for a group. Starting one turns the lamps on. */
export async function writeRoomEffect(session: HueSession, house: House, roomId: string, effect: string): Promise<string[]> {
  const warnings = await Promise.all(lampsForEffect(house, roomId, effect).map(async (lamp) => {
    const problems = await writeLight(session, lamp.id, effectPatch(lamp, effect));
    // A lamp that was silent all along has nothing new to report.
    return lamp.reachable === false ? [] : problems;
  }));
  return warnings.flat();
}

/** A brightness turns the room on. */
export async function writeRoom(session: HueSession, house: House, roomId: string, patch: RoomPatch): Promise<string[]> {
  const room = roomById(house, roomId);
  return writeGroupedLight(session, groupOf(room), patch.brightness === undefined ? patch : { ...patch, on: true });
}

export async function restoreRoomLights(
  session: HueSession,
  house: House,
  roomId: string,
  lights: readonly LightSnapshot[],
  durationMs?: number,
): Promise<string[]> {
  const room = roomById(house, roomId);
  const roomLights = new Set(room.lightIds);
  const seen = new Set<string>();
  for (const light of lights) {
    if (!roomLights.has(light.id)) throw new Error("light is not in that room");
    if (seen.has(light.id)) throw new Error("restore repeats a room light");
    seen.add(light.id);
  }
  for (const lightId of room.lightIds) {
    if (!seen.has(lightId)) throw new Error("restore is missing a room light");
  }
  const known = new Map(house.lights.map((light) => [light.id, light]));
  const warnings = await Promise.all(lights.map((light) => writeLight(session, light.id, { ...restorePatch(light, known.get(light.id)?.effects), durationMs })));
  return warnings.flat();
}

/** A warning is returned and not thrown, because the bridge has played the scene and most lamps have followed. */
export async function playScene(session: HueSession, sceneId: string, dynamic: boolean, durationMs?: number): Promise<string[]> {
  const response = await session.request({
    method: "PUT",
    path: `/clip/v2/resource/scene/${sceneId}`,
    // JSON leaves out a duration that is undefined, and the bridge then takes its usual time.
    body: JSON.stringify({ recall: { action: dynamic ? "dynamic_palette" : "active", duration: durationMs } }),
  });
  return clipWarnings(response);
}
