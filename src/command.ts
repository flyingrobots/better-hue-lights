import { takeFade } from "./fade.ts";
import { isRoom, normalize, resolveRoom, resolveScene, type House, type HouseRoom } from "./house.ts";

export const ANIMATIONS = ["breathe", "chase", "ember", "tide", "aurora"] as const;
export type AnimationName = (typeof ANIMATIONS)[number];

export type Command =
  | { kind: "describe_house" }
  | { kind: "set_room"; room: string; on?: boolean; brightness?: number; durationMs?: number }
  | { kind: "recall_scene"; scene: string; room: string; durationMs?: number }
  | { kind: "animate_room"; room: string; animation: AnimationName }
  | { kind: "stop_animation" };

export function interpretCommand(text: string, house: House): Command {
  const { rest, ...fade } = takeFade(normalize(text), [...house.rooms, ...house.scenes].map(({ name }) => normalize(name)));
  const spoken = normalize(rest.replace(/[.?!,]/g, ""));
  if (spoken.length === 0) throw new Error("say or type a lighting command");

  if (/\b(stop|halt|cancel)\b/.test(spoken) && /\b(animation|animate|lights?)\b/.test(spoken)) {
    return { kind: "stop_animation" };
  }
  if (spoken === "stop" || spoken === "stop animation") return { kind: "stop_animation" };

  if (/\b(list|show|what|which)\b/.test(spoken) && /\b(room|rooms|zones?|scene|scenes|lights?|house)\b/.test(spoken)) {
    return { kind: "describe_house" };
  }

  const animation = ANIMATIONS.find((name) => spoken.includes(name));
  if (animation !== undefined || /\banimate\b/.test(spoken)) {
    if (animation === undefined) throw new Error(`name an animation: ${ANIMATIONS.join(", ")}`);
    const room = findRoomInText(spoken, house);
    return { kind: "animate_room", room: room.name, animation };
  }

  const sceneHit = findSceneInText(spoken, house);
  if (sceneHit !== null && /\b(scene|play|recall|activate|fade)\b/.test(spoken)) {
    return { kind: "recall_scene", scene: sceneHit.scene.name, room: sceneHit.roomName, ...fade };
  }

  const room = findRoomInText(spoken, house);
  const brightness = spoken.match(/\b(\d{1,3})\s*(percent|%)?\b/);
  if (brightness !== null && brightness[1] !== undefined && /\b(set|dim|fade|brightness|percent|%)\b/.test(spoken)) {
    const value = Number(brightness[1]);
    if (value > 100) throw new Error("brightness must be from 0 to 100");
    return { kind: "set_room", room: room.name, brightness: value, ...fade };
  }

  if (/\b(off|dark)\b/.test(spoken)) return { kind: "set_room", room: room.name, on: false, ...fade };
  if (/\b(on|bright)\b/.test(spoken)) return { kind: "set_room", room: room.name, on: true, ...fade };

  throw new Error(`could not tell what to do with: ${text}`);
}

function findRoomInText(spoken: string, house: House) {
  const room = mentionedRoom(spoken, house);
  if (room !== undefined) return room;
  const token = spoken.replace(/\b(the|a|an|in|with|to|room|zone|lights?|turn|set|make|play|fade|animate)\b/g, " ").trim();
  return resolveRoom(token, house);
}

/** The longest name wins, so "living + dining" is that zone and not the Dining room. A room wins over a zone of the same name. */
function mentionedRoom(spoken: string, house: House): HouseRoom | undefined {
  return house.rooms.filter((room) => mentions(spoken, room)).sort((a, b) => b.name.length - a.name.length)[0];
}

/** A zone can have an everyday name such as Work, so it must be a word of its own and not a part of "workday". */
function mentions(spoken: string, room: HouseRoom): boolean {
  const name = normalize(room.name);
  if (isRoom(room)) return spoken.includes(name);
  return ` ${spoken} `.includes(` ${name} `);
}

function findSceneInText(spoken: string, house: House): { scene: { name: string }; roomName: string } | null {
  const matches = house.scenes.filter((scene) => spoken.includes(normalize(scene.name)));
  if (matches.length === 0) return null;
  const inZone = new Set(house.rooms.filter((room) => !isRoom(room)).map((room) => room.id));
  const zoneRank = (scene: (typeof matches)[number]): number => (scene.roomId !== null && inZone.has(scene.roomId) ? 1 : 0);
  // With no room named, a scene in a room comes before one of the same name in a zone, which reaches more lights.
  const scene = [...matches].sort((a, b) => b.name.length - a.name.length || zoneRank(a) - zoneRank(b))[0];
  if (scene === undefined) return null;
  const room = mentionedRoom(spoken, house) ?? house.rooms.find((candidate) => candidate.id === scene.roomId);
  if (room === undefined) throw new Error(`scene ${scene.name} is not attached to a room`);
  const resolved = resolveScene(scene.name, house, room);
  return { scene: resolved, roomName: room.name };
}
