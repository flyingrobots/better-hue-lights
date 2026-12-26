import { randomUUID } from "node:crypto";
import { z } from "zod";
import { spacesPath } from "./config-dir.ts";
import { isRoom, type House, type HouseLight, type HouseRoom } from "./house.ts";
import type { HueSession } from "./hue-session.ts";
import { jsonFile, type JsonFile } from "./json-file.ts";
import { writeGroupedLight, writeLight, type GroupedLightPatch, type LightPatch } from "./light-write.ts";

const PRESET_IDS: readonly string[] = ["awake", "sleep", "off"];
const SLEEP_ROOM = "bathroom";

const unit = z.number().min(0).max(1);

const actionSchema = z
  .object({
    roomId: z.string().min(1).optional(),
    /** Sets every room this space does not name. */
    home: z.boolean().optional(),
    on: z.boolean(),
    brightness: z.number().min(0).max(100).optional(),
    mirek: z.number().int().min(153).max(500).optional(),
    xy: z.object({ x: unit, y: unit }).optional(),
  })
  .refine((action) => (action.home === true) !== (action.roomId !== undefined), { message: "an action names one room or the home" })
  .refine((action) => action.mirek === undefined || action.xy === undefined, { message: "name mirek or xy, not both" });

const actionsSchema = z.array(actionSchema).min(1).max(100);
const titleSchema = z.string().trim().min(1).max(40);

const storedSchema = z.array(z.object({ id: z.string().min(1), title: titleSchema, detail: z.string(), actions: actionsSchema }));

export const spaceSaveSchema = z
  .object({
    /** The space to replace. Without it a new one is made. */
    id: z.string().min(1).optional(),
    title: titleSchema,
    /** Written from the actions when it is left out. */
    detail: z.string().trim().max(160).optional(),
    actions: actionsSchema.optional(),
    /** Takes the actions from how the rooms are now. */
    current: z.literal(true).optional(),
  })
  .refine((save) => (save.actions !== undefined) !== (save.current === true), { message: "send actions, or current: true, but not both" });

export type SpaceAction = z.infer<typeof actionSchema>;
export type Space = z.infer<typeof storedSchema>[number];
export type SpaceSave = z.infer<typeof spaceSaveSchema>;

export type SpaceStore = JsonFile<Space[]>;

export type Spaces = {
  list: (house: House) => Promise<Space[]>;
  save: (house: House, save: SpaceSave) => Promise<Space>;
  remove: (house: House, id: string) => Promise<void>;
};

export type SpaceWrite =
  | { kind: "grouped"; groupedLightId: string; patch: GroupedLightPatch }
  | { kind: "light"; lightId: string; patch: LightPatch };

export function defaultSpaces(house: House): Space[] {
  const sleepRoom = roomsOf(house).find((room) => room.name.trim().toLowerCase() === SLEEP_ROOM);
  const sleep: Space[] =
    sleepRoom === undefined
      ? []
      : [
          {
            id: "sleep",
            title: "Sleep",
            detail: `${sleepRoom.name} at 20 percent. Everything else off.`,
            actions: [{ home: true, on: false }, { roomId: sleepRoom.id, on: true, brightness: 20 }],
          },
        ];
  return [
    { id: "awake", title: "Awake", detail: "Every light on, full brightness, neutral white.", actions: [{ home: true, on: true, brightness: 100, mirek: 250 }] },
    ...sleep,
    { id: "off", title: "All off", detail: "Turn every light off.", actions: [{ home: true, on: false }] },
  ];
}

export function createSpaces(store: SpaceStore): Spaces {
  let last: Promise<unknown> = Promise.resolve();

  /** Runs changes one after another, so two saves at once cannot drop each other's space. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = last.then(work, work);
    last = run.catch(() => undefined);
    return run;
  }

  async function list(house: House): Promise<Space[]> {
    return (await store.read()) ?? defaultSpaces(house);
  }

  return {
    list,
    save: (house, save) =>
      inTurn(async () => {
        const spaces = await list(house);
        if (save.id !== undefined && !spaces.some((space) => space.id === save.id)) throw new Error("no space matches that id");
        const actions = save.actions ?? captureActions(house);
        if (actions.length === 0) throw new Error("no room has a light to save");
        if (actions.some((action) => action.roomId !== undefined && !roomsOf(house).some((room) => room.id === action.roomId))) {
          throw new Error("no room matches that id");
        }
        const detail = save.detail === undefined || save.detail === "" ? describeActions(actions, house) : save.detail;
        const saved: Space = { id: save.id ?? randomUUID(), title: save.title, detail, actions };
        await store.write(save.id === undefined ? [...spaces, saved] : spaces.map((space) => (space.id === saved.id ? saved : space)));
        return saved;
      }),
    remove: (house, id) =>
      inTurn(async () => {
        const spaces = await list(house);
        const target = spaces.find((space) => space.id === id);
        if (target === undefined) throw new Error("no space matches that id");
        if (PRESET_IDS.includes(id)) throw new Error(`${target.title} is a preset and cannot be deleted`);
        await store.write(spaces.filter((space) => space.id !== id));
      }),
  };
}

export function fileSpaceStore(path = spacesPath()): SpaceStore {
  return jsonFile(path, storedSchema);
}

export async function applySpace(session: HueSession, house: House, space: Space): Promise<string[]> {
  const gone = space.actions.some((action) => action.roomId !== undefined && !roomsOf(house).some((room) => room.id === action.roomId));
  const writes = planSpace(space.actions, house);
  if (writes.length === 0) throw new Error(`none of the rooms in ${space.title} exist`);
  const results = await Promise.all(
    writes.map((write) =>
      write.kind === "grouped"
        ? writeGroupedLight(session, write.groupedLightId, write.patch)
        : writeLight(session, write.lightId, write.patch),
    ),
  );
  return [...(gone ? [`a room in ${space.title} no longer exists`] : []), ...results.flat()];
}

/** Spaces are made of rooms. A zone shares lights with rooms, so setting both could write one light twice. */
function roomsOf(house: House): HouseRoom[] {
  return house.rooms.filter(isRoom);
}

/** Each light gets at most one write, because the writes go out together and could land in any order. */
export function planSpace(actions: readonly SpaceAction[], house: House): SpaceWrite[] {
  const rooms = roomsOf(house);
  const grouped = rooms.filter((room) => room.groupedLightId !== null);
  const inGroup = new Set(grouped.flatMap((room) => room.lightIds));
  const alone = house.lights.filter((light) => !inGroup.has(light.id));
  const loose = alone.flatMap((light): SpaceWrite[] => {
    const action = actionFor(actions, rooms.find((room) => room.lightIds.includes(light.id)));
    return action === undefined ? [] : [{ kind: "light", lightId: light.id, patch: lampPatch(light, action) }];
  });
  return [...groupWrites(actions, grouped, alone.length === 0, house.homeGroupedLightId), ...loose];
}

function groupWrites(actions: readonly SpaceAction[], rooms: readonly HouseRoom[], reachesAll: boolean, homeId: string | null): SpaceWrite[] {
  const base = actionFor(actions, undefined);
  const wanted = rooms.map((room) => actionFor(actions, room));
  // The home group also reaches the lights outside every grouped room, so those must want the same thing.
  const all = reachesAll ? (wanted[0] ?? base) : base;
  if (homeId !== null && all !== undefined && wanted.every((action) => action !== undefined && sameState(action, all))) {
    return [{ kind: "grouped", groupedLightId: homeId, patch: groupPatch(all) }];
  }
  return rooms.flatMap((room, index) => {
    const action = wanted[index];
    return action === undefined || room.groupedLightId === null ? [] : [{ kind: "grouped" as const, groupedLightId: room.groupedLightId, patch: groupPatch(action) }];
  });
}

/** What a space does to one room, or to a light in no room: the room's own action, else the home action. */
function actionFor(actions: readonly SpaceAction[], room: HouseRoom | undefined): SpaceAction | undefined {
  const own = actions.filter((action) => room !== undefined && action.roomId === room.id).at(-1);
  return own ?? actions.filter((action) => action.home === true).at(-1);
}

function sameState(a: SpaceAction, b: SpaceAction): boolean {
  return JSON.stringify(groupPatch(a)) === JSON.stringify(groupPatch(b));
}

function groupPatch(action: SpaceAction): GroupedLightPatch {
  if (!action.on) return { on: false };
  const patch: GroupedLightPatch = { on: true };
  if (action.brightness !== undefined) patch.brightness = action.brightness;
  if (action.mirek !== undefined) patch.mirek = action.mirek;
  if (action.xy !== undefined) patch.xy = action.xy;
  return patch;
}

function lampPatch(light: HouseLight, action: SpaceAction): LightPatch {
  const { mirek, xy, ...patch } = groupPatch(action);
  if (mirek !== undefined && light.mirekMin !== null && light.mirekMax !== null) {
    return { ...patch, mirek: Math.min(light.mirekMax, Math.max(light.mirekMin, mirek)) };
  }
  return xy !== undefined && light.color ? { ...patch, xy } : patch;
}

/** One action per room. A room's lit lamps are reduced to one brightness and one color, which is all a room action holds. */
export function captureActions(house: House): SpaceAction[] {
  return roomsOf(house).flatMap((room): SpaceAction[] => {
    const lamps = house.lights.filter((light) => room.lightIds.includes(light.id));
    if (lamps.length === 0) return [];
    const lit = lamps.filter((light) => light.on);
    if (lit.length === 0) return [{ roomId: room.id, on: false }];
    const answering = lit.filter((light) => light.reachable !== false);
    return [{ roomId: room.id, on: true, ...shownState(answering.length > 0 ? answering : lit) }];
  });
}

function shownState(lamps: readonly HouseLight[]): Pick<SpaceAction, "brightness" | "mirek" | "xy"> {
  const state: Pick<SpaceAction, "brightness" | "mirek" | "xy"> = {};
  const levels = lamps.flatMap((light) => (light.brightness === null ? [] : [light.brightness]));
  const whites = lamps.flatMap((light) => (light.mirek === null ? [] : [light.mirek]));
  const colors = lamps.flatMap((light) => (light.mirek === null && light.xy !== null ? [light.xy] : []));
  if (levels.length > 0) state.brightness = Math.max(1, mean(levels));
  if (whites.length > 0 && whites.length >= colors.length) state.mirek = Math.min(500, Math.max(153, mean(whites)));
  else if (colors[0] !== undefined) state.xy = colors[0];
  return state;
}

function mean(values: readonly number[]): number {
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

export function describeActions(actions: readonly SpaceAction[], house: House): string {
  const rooms = roomsOf(house).map((room) => ({ name: room.name, action: actionFor(actions, room) }));
  const lit = rooms.filter((room) => room.action?.on === true);
  const dark = rooms.filter((room) => room.action?.on === false);
  const untouched = lit.length + dark.length < rooms.length;
  const levels = new Set(lit.map((room) => level(room.action)));
  const parts: string[] = [];
  if (lit.length === rooms.length && levels.size === 1) parts.push(`Every room ${[...levels][0]}.`);
  else if (lit.length > 3) parts.push(`${lit.length} rooms on.`);
  else if (lit.length > 0) parts.push(`${lit.map((room) => `${room.name} ${level(room.action)}`).join(", ")}.`);
  if (dark.length === rooms.length) parts.push("Every room off.");
  else if (dark.length > 0 && !untouched) parts.push("Everything else off.");
  else if (dark.length > 0) parts.push(dark.length > 3 ? `${dark.length} rooms off.` : `${dark.map((room) => room.name).join(", ")} off.`);
  if (untouched) parts.push("Other rooms unchanged.");
  return parts.join(" ");
}

function level(action: SpaceAction | undefined): string {
  return action?.brightness === undefined ? "on" : `at ${Math.round(action.brightness)} percent`;
}
