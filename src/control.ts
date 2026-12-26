import type { Command } from "./command.ts";
import { interpretCommand } from "./command.ts";
import { resolveRoom, resolveScene, type House } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import type { LampOwner } from "./lamp-owner.ts";

/** Changes that name a room or a scene in words, as people type them and agents send them. */
export async function executeCommand(lamps: LampOwner, session: HueSession, text: string): Promise<unknown> {
  const house = await session.snapshot();
  return executeParsed(lamps, session, house, interpretCommand(text, house));
}

async function executeParsed(lamps: LampOwner, session: HueSession, house: House, command: Command): Promise<unknown> {
  switch (command.kind) {
    case "describe_house":
      return house;
    case "set_room":
      return setRoom(lamps, session, house, command.room, command.on, command.brightness);
    case "recall_scene":
      return recallScene(lamps, session, house, command.scene, command.room);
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
): Promise<{ room: string; on: boolean | null; brightness: number | null }> {
  const room = resolveRoom(roomName, house);
  if (room.groupedLightId === null) throw new Error(`room ${room.name} has no grouped light`);
  const body: Record<string, unknown> = { dynamics: { duration: 400 } };
  if (on !== undefined) body.on = { on };
  if (brightness !== undefined) {
    body.on = { on: true };
    body.dimming = { brightness };
  }
  await lamps.write(room.lightIds, () => session.request({
    method: "PUT",
    path: `/clip/v2/resource/grouped_light/${room.groupedLightId}`,
    body: JSON.stringify(body),
  }));
  return { room: room.name, on: on ?? (brightness === undefined ? null : true), brightness: brightness ?? null };
}

export async function recallScene(
  lamps: LampOwner,
  session: HueSession,
  house: House,
  sceneName: string,
  roomName: string,
): Promise<{ scene: string; room: string }> {
  const room = resolveRoom(roomName, house);
  const scene = resolveScene(sceneName, house, room);
  await lamps.write(room.lightIds, () => session.request({
    method: "PUT",
    path: `/clip/v2/resource/scene/${scene.id}`,
    body: JSON.stringify({ recall: { action: "active" } }),
  }));
  return { scene: scene.name, room: room.name };
}
