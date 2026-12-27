import type { Command } from "./command.ts";
import { interpretCommand } from "./command.ts";
import type { StartedEffect } from "./effect-engine.ts";
import { resolveRoom, resolveScene, type House } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import type { LampOwner } from "./lamp-owner.ts";
import type { MotionStop } from "./lamp-restore.ts";
import { groupOf, playScene, writeRoom } from "./light-write.ts";
import { publicHouse, type PublicHouse } from "./public-house.ts";

/** `warnings` is what the bridge said about lamps that may not have followed. */
export type RoomSet = { room: string; on: boolean | null; brightness: number | null; warnings: string[] };
export type ScenePlayed = { scene: string; room: string; warnings: string[] };
export type CommandResult = PublicHouse | RoomSet | ScenePlayed | StartedEffect | MotionStop;

/** Changes that name a room or a scene in words, as people type them and agents send them. */
export async function executeCommand(lamps: LampOwner, session: HueSession, text: string): Promise<CommandResult> {
  const house = await session.snapshot();
  return executeParsed(lamps, session, house, interpretCommand(text, house));
}

async function executeParsed(lamps: LampOwner, session: HueSession, house: House, command: Command): Promise<CommandResult> {
  switch (command.kind) {
    case "describe_house":
      return publicHouse(house, lamps);
    case "set_room":
      return setRoom(lamps, session, house, command.room, command.on, command.brightness, command.durationMs);
    case "recall_scene":
      return recallScene(lamps, session, house, command.scene, command.room, command.durationMs);
    case "animate_room":
      return lamps.startEffect(session, command.room, command.animation);
    case "stop_animation":
      return lamps.stopMotion();
    default: {
      const exhaustive: never = command;
      throw new Error(`unknown command ${String(exhaustive)}`);
    }
  }
}

export async function setRoom(
  lamps: LampOwner,
  session: HueSession,
  house: House,
  roomName: string,
  on: boolean | undefined,
  brightness: number | undefined,
  durationMs?: number,
): Promise<RoomSet> {
  requireChange(on, brightness);
  const room = resolveRoom(roomName, house);
  // Checked before anything on its lamps is ended.
  groupOf(room);
  const warnings = await lamps.write(room.lightIds, () => writeRoom(session, house, room.id, { on, brightness, durationMs }));
  return roomSet(room.name, on, brightness, warnings);
}

/** Without one, the bridge would take the request and change nothing, and the answer would look like a success. */
export function requireChange(on: boolean | undefined, brightness: number | undefined): void {
  if (on === undefined && brightness === undefined) throw new Error("name on or brightness for the room");
}

/** A brightness turns the room on. */
export function roomSet(room: string, on: boolean | undefined, brightness: number | undefined, warnings: string[]): RoomSet {
  return { room, on: on ?? (brightness === undefined ? null : true), brightness: brightness ?? null, warnings };
}

export async function recallScene(
  lamps: LampOwner,
  session: HueSession,
  house: House,
  sceneName: string,
  roomName: string,
  durationMs?: number,
): Promise<ScenePlayed> {
  const room = resolveRoom(roomName, house);
  const scene = resolveScene(sceneName, house, room);
  const warnings = await lamps.write(room.lightIds, () => playScene(session, scene.id, false, durationMs));
  return { scene: scene.name, room: room.name, warnings };
}
