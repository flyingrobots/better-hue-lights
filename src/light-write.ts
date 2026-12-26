import { z } from "zod";
import { clipWarnings } from "./clip-result.ts";
import { resolveRoom, type House, type HouseLight } from "./house.ts";
import type { HueSession } from "./hue-session.ts";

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
  })
  .refine((patch) => patch.on !== undefined || patch.brightness !== undefined || patch.mirek !== undefined || patch.xy !== undefined, {
    message: "name at least one of on, brightness, mirek, or xy",
  });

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
});

export const roomRestoreSchema = z.object({
  lights: z.array(lightSnapshotSchema),
});

export const sceneRecallSchema = z.object({
  /** True lets the bridge move the lamps through the scene's palette by itself. */
  dynamic: z.boolean().optional(),
});

export type LightPatch = z.infer<typeof lightPatchSchema>;
export type RoomPatch = z.infer<typeof roomPatchSchema>;
export type LightSnapshot = z.infer<typeof lightSnapshotSchema>;
export type RoomRestore = z.infer<typeof roomRestoreSchema>;

export function restorePatch(light: LightSnapshot): LightPatch {
  if (!light.on) return { on: false };
  const patch: LightPatch = { on: true };
  if (light.brightness !== null) patch.brightness = light.brightness;
  // The bridge reports xy in white mode too, so a usable mirek decides the mode.
  if (light.mirek !== null && Number.isInteger(light.mirek) && light.mirek >= 153 && light.mirek <= 500) patch.mirek = light.mirek;
  else if (light.color && light.xy !== null) patch.xy = { x: light.xy.x, y: light.xy.y };
  return patch;
}

/**
 * The write that puts a lamp back to how it was before an effect or a light pattern. Also gives a lamp that was off its
 * old color back, so that it does not come on in the effect's color later.
 */
export function restoreBody(light: HouseLight, fadeMs: number): string {
  // The bridge reports xy in white mode too, so a mirek decides the mode.
  const white = light.mirek !== null && light.mirekMin !== null;
  return JSON.stringify({
    on: { on: light.on },
    ...(light.brightness === null ? {} : { dimming: { brightness: light.brightness } }),
    ...(white ? { color_temperature: { mirek: light.mirek } } : light.color && light.xy !== null ? { color: { xy: light.xy } } : {}),
    dynamics: { duration: fadeMs },
  });
}

export async function writeLight(session: HueSession, lightId: string, patch: LightPatch): Promise<string[]> {
  const body: Record<string, unknown> = { dynamics: { duration: 400 } };
  if (patch.on !== undefined) body.on = { on: patch.on };
  if (patch.brightness !== undefined) {
    body.dimming = { brightness: patch.brightness };
    if (patch.on === undefined && patch.brightness > 0) body.on = { on: true };
  }
  if (patch.mirek !== undefined) body.color_temperature = { mirek: patch.mirek };
  if (patch.xy !== undefined) body.color = { xy: patch.xy };
  const response = await session.request({
    method: "PUT",
    path: `/clip/v2/resource/light/${lightId}`,
    body: JSON.stringify(body),
  });
  return clipWarnings(response);
}

export type GroupedLightPatch = {
  on: boolean;
  brightness?: number;
  mirek?: number;
  xy?: { x: number; y: number };
};

export async function writeGroupedLight(session: HueSession, groupedLightId: string, patch: GroupedLightPatch): Promise<string[]> {
  const body: Record<string, unknown> = { dynamics: { duration: 400 }, on: { on: patch.on } };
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

export async function writeRoom(session: HueSession, house: House, roomId: string, patch: RoomPatch): Promise<string[]> {
  const room = house.rooms.find((candidate) => candidate.id === roomId);
  if (room === undefined) throw new Error("no room matches that id");
  if (room.groupedLightId === null) throw new Error(`room ${room.name} has no grouped light`);
  const body: Record<string, unknown> = { dynamics: { duration: 400 } };
  if (patch.on !== undefined) body.on = { on: patch.on };
  if (patch.brightness !== undefined) {
    body.on = { on: true };
    body.dimming = { brightness: patch.brightness };
  }
  if (patch.mirek !== undefined) body.color_temperature = { mirek: patch.mirek };
  if (patch.xy !== undefined) body.color = { xy: patch.xy };
  const response = await session.request({
    method: "PUT",
    path: `/clip/v2/resource/grouped_light/${room.groupedLightId}`,
    body: JSON.stringify(body),
  });
  return clipWarnings(response);
}

export async function restoreRoomLights(session: HueSession, house: House, roomId: string, lights: readonly LightSnapshot[]): Promise<string[]> {
  const room = house.rooms.find((candidate) => candidate.id === roomId);
  if (room === undefined) throw new Error("no room matches that id");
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
  const warnings = await Promise.all(lights.map((light) => writeLight(session, light.id, restorePatch(light))));
  return warnings.flat();
}

export async function recallSceneById(session: HueSession, house: House, sceneId: string, dynamic: boolean): Promise<{ scene: string; room: string | null }> {
  const scene = house.scenes.find((candidate) => candidate.id === sceneId);
  if (scene === undefined) throw new Error("no scene matches that id");
  const response = await session.request({
    method: "PUT",
    path: `/clip/v2/resource/scene/${scene.id}`,
    body: JSON.stringify({ recall: { action: dynamic ? "dynamic_palette" : "active" } }),
  });
  const warnings = clipWarnings(response);
  if (warnings.length > 0) throw new Error(warnings.join("; "));
  return { scene: scene.name, room: scene.roomName };
}

export function roomNamed(house: House, name: string) {
  return resolveRoom(name, house);
}
