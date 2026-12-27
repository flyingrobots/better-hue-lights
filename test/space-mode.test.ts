import { describe, expect, test } from "bun:test";
import type { House } from "../src/house.ts";
import type { HueSession } from "../src/hue-session.ts";
import { mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applySpace,
  captureActions,
  createSpaces,
  defaultSpaces,
  describeActions,
  fileSpaceStore,
  planSpace,
  type Space,
  type SpaceAction,
  type SpaceStore,
} from "../src/space-mode.ts";

const house: House = {
  homeGroupedLightId: "group-home",
  rooms: [
    { id: "room-bath", kind: "room", name: "Bathroom", groupedLightId: "group-bath", lightIds: ["bath-a"] },
    { id: "room-kitchen", kind: "room", name: "Kitchen", groupedLightId: "group-kitchen", lightIds: ["kitchen-a"] },
  ],
  lights: [
    {
      id: "bath-a",
      name: "Bathroom A",
      roomName: "Bathroom",
      on: false,
      brightness: 40,
      color: true,
      xy: { x: 0.4, y: 0.3 },
      mirek: 320,
      mirekMin: 153,
      mirekMax: 500,
      dimmable: true,
      capabilities: "color",
      gamut: null,
      gamutType: null,
      effects: [],
      activeEffect: null,
      reachable: true,
    },
    {
      id: "kitchen-a",
      name: "Kitchen A",
      roomName: "Kitchen",
      on: true,
      brightness: 80,
      color: true,
      xy: { x: 0.5, y: 0.4 },
      mirek: 280,
      mirekMin: 153,
      mirekMax: 500,
      dimmable: true,
      capabilities: "color",
      gamut: null,
      gamutType: null,
      effects: [],
      activeEffect: null,
      reachable: true,
    },
  ],
  scenes: [],
};

function preset(id: string, from: House = house): Space {
  const space = defaultSpaces(from).find((candidate) => candidate.id === id);
  if (space === undefined) throw new Error(`no preset ${id}`);
  return space;
}

function plan(id: string, from: House = house) {
  return planSpace(preset(id, from).actions, from);
}

describe("preset spaces", () => {
  test("awake writes the home grouped light once", () => {
    expect(plan("awake")).toEqual([
      { kind: "grouped", groupedLightId: "group-home", patch: { on: true, brightness: 100, mirek: 250 } },
    ]);
  });

  test("sleep dims the bathroom group and turns every other room group off", () => {
    expect(plan("sleep")).toEqual([
      { kind: "grouped", groupedLightId: "group-bath", patch: { on: true, brightness: 20 } },
      { kind: "grouped", groupedLightId: "group-kitchen", patch: { on: false } },
    ]);
  });

  test("off writes the home grouped light once", () => {
    expect(plan("off")).toEqual([{ kind: "grouped", groupedLightId: "group-home", patch: { on: false } }]);
  });

  test("off writes each room group when the home grouped light is absent", () => {
    const roomsOnly: House = { ...house, homeGroupedLightId: null };
    expect(plan("off", roomsOnly)).toEqual([
      { kind: "grouped", groupedLightId: "group-bath", patch: { on: false } },
      { kind: "grouped", groupedLightId: "group-kitchen", patch: { on: false } },
    ]);
  });

  test("a light outside every grouped room is written on its own", () => {
    const loose: House = {
      ...house,
      lights: [
        ...house.lights,
        {
          id: "loose-a",
          name: "Porch",
          roomName: null,
          on: true,
          brightness: 50,
          color: false,
          xy: null,
          mirek: 300,
          mirekMin: 153,
          mirekMax: 500,
          dimmable: true,
          capabilities: "white_ambiance",
          gamut: null,
          gamutType: null,
          effects: [],
          activeEffect: null,
          reachable: true,
        },
      ],
    };
    expect(plan("off", loose)).toEqual([
      { kind: "grouped", groupedLightId: "group-home", patch: { on: false } },
      { kind: "light", lightId: "loose-a", patch: { on: false } },
    ]);
  });

  test("a house without a bathroom has no Sleep preset", () => {
    const noBath = { ...house, rooms: house.rooms.slice(1) };
    expect(defaultSpaces(noBath).map((space) => space.id)).toEqual(["awake", "off"]);
  });

  test("off sends one grouped light write", async () => {
    const calls: Array<{ method: string; path: string; body?: string }> = [];
    const session: HueSession = {
      credentials: {
        bridgeHost: "127.0.0.1",
        bridgeId: "0011223344556677",
        applicationKey: "test-key",
        clientKey: "test-client",
      },
      snapshot: async () => house,
      refreshLights: async () => house,
      request: async (call) => {
        calls.push(call);
        return JSON.stringify({ errors: [], data: [{ rid: "ok", rtype: "grouped_light" }] });
      },
    };
    await applySpace(session, house, preset("off"));
    expect(calls).toEqual([
      {
        method: "PUT",
        path: "/clip/v2/resource/grouped_light/group-home",
        body: JSON.stringify({ dynamics: { duration: 400 }, on: { on: false } }),
      },
    ]);
  });
});

const quiet = { credentials: { bridgeHost: "", bridgeId: "", applicationKey: "", clientKey: "" }, snapshot: async () => house, refreshLights: async () => house };

describe("planning a custom space", () => {
  test("leaves rooms it does not name alone", () => {
    expect(planSpace([{ roomId: "room-kitchen", on: true, brightness: 35, xy: { x: 0.6, y: 0.3 } }], house)).toEqual([
      { kind: "grouped", groupedLightId: "group-kitchen", patch: { on: true, brightness: 35, xy: { x: 0.6, y: 0.3 } } },
    ]);
  });

  test("a room action wins over the home action in either order", () => {
    const actions: SpaceAction[] = [{ home: true, on: false }, { roomId: "room-bath", on: true, brightness: 20 }];
    expect(planSpace(actions, house)).toEqual(planSpace([...actions].reverse(), house));
    expect(planSpace(actions, house)).toHaveLength(2);
  });

  test("rooms that all want the same thing become one home write", () => {
    const actions = house.rooms.map((room) => ({ roomId: room.id, on: false }));
    expect(planSpace(actions, house)).toEqual([{ kind: "grouped", groupedLightId: "group-home", patch: { on: false } }]);
  });

  test("a home write is not used when it would reach a light nobody named", () => {
    const porch = { ...house.lights[0]!, id: "porch", roomName: null };
    const actions = house.rooms.map((room) => ({ roomId: room.id, on: false }));
    expect(planSpace(actions, { ...house, lights: [...house.lights, porch] }).map((write) => write.kind)).toEqual(["grouped", "grouped"]);
  });

  test("a room without a group is written lamp by lamp, within what each lamp can do", () => {
    const ungrouped: House = {
      ...house,
      rooms: house.rooms.map((room) => ({ ...room, groupedLightId: null })),
      lights: house.lights.map((light) => ({ ...light, color: false, mirekMax: 454 })),
    };
    expect(planSpace([{ roomId: "room-bath", on: true, mirek: 500 }], ungrouped)).toEqual([{ kind: "light", lightId: "bath-a", patch: { on: true, mirek: 454 } }]);
    expect(planSpace([{ roomId: "room-bath", on: true, xy: { x: 0.6, y: 0.3 } }], ungrouped)).toEqual([{ kind: "light", lightId: "bath-a", patch: { on: true } }]);
  });

  test("a room that is gone is reported and the rest still applies", async () => {
    const paths: string[] = [];
    const session: HueSession = { ...quiet, request: async (call) => (paths.push(call.path), JSON.stringify({ errors: [], data: [] })) };
    const space = { id: "x", title: "X", detail: "", actions: [{ roomId: "gone", on: true }, { roomId: "room-bath", on: false }] };
    expect(await applySpace(session, house, space)).toEqual(["a room in X no longer exists"]);
    expect(paths).toEqual(["/clip/v2/resource/grouped_light/group-bath"]);
    await expect(applySpace(session, house, { ...space, actions: space.actions.slice(0, 1) })).rejects.toThrow("none of the rooms in X exist");
  });
});

describe("capturing the current house", () => {
  test("keeps each room's power, average lit brightness, and white", () => {
    const lit = { ...house.lights[1]!, id: "kitchen-b", brightness: 41, mirek: 300 };
    const dark = { ...house.lights[1]!, id: "kitchen-c", on: false, brightness: 100, mirek: 153 };
    const mixed: House = {
      ...house,
      rooms: [house.rooms[0]!, { ...house.rooms[1]!, lightIds: ["kitchen-a", "kitchen-b", "kitchen-c"] }],
      lights: [...house.lights, lit, dark],
    };
    expect(captureActions(mixed)).toEqual([
      { roomId: "room-bath", on: false },
      { roomId: "room-kitchen", on: true, brightness: 61, mirek: 290 },
    ]);
  });

  test("keeps a room's color", () => {
    const red: House = { ...house, lights: house.lights.map((light) => ({ ...light, mirek: null })) };
    expect(captureActions(red)[1]).toEqual({ roomId: "room-kitchen", on: true, brightness: 80, xy: { x: 0.5, y: 0.4 } });
  });
});

describe("describing a space", () => {
  test.each<[string, SpaceAction[]]>([
    ["Bathroom at 20 percent. Everything else off.", [{ home: true, on: false }, { roomId: "room-bath", on: true, brightness: 20 }]],
    ["Every room at 100 percent.", [{ home: true, on: true, brightness: 100 }]],
    ["Every room off.", [{ home: true, on: false }]],
    ["Kitchen on. Other rooms unchanged.", [{ roomId: "room-kitchen", on: true }]],
    ["Kitchen off. Other rooms unchanged.", [{ roomId: "room-kitchen", on: false }]],
    ["Bathroom at 10 percent, Kitchen at 50 percent.", [{ roomId: "room-bath", on: true, brightness: 10 }, { roomId: "room-kitchen", on: true, brightness: 50 }]],
  ])("%s", (text, actions) => {
    expect(describeActions(actions, house)).toBe(text);
  });
});

describe("stored spaces", () => {
  const dim: SpaceAction[] = [{ roomId: "room-kitchen", on: true, brightness: 30 }];

  test("starts from the presets and adds to them", async () => {
    const spaces = createSpaces(memoryStore());
    expect(await spaces.list(house)).toEqual(defaultSpaces(house));
    const saved = await spaces.save(house, { title: "Dinner", actions: dim });
    expect(saved).toEqual({ id: saved.id, title: "Dinner", detail: "Kitchen at 30 percent. Other rooms unchanged.", actions: dim });
    expect((await spaces.list(house)).map((space) => space.title)).toEqual(["Awake", "Sleep", "All off", "Dinner"]);
  });

  test("an update keeps the space's place", async () => {
    const spaces = createSpaces(memoryStore());
    await spaces.save(house, { id: "sleep", title: "Sleep", actions: dim });
    const after = await spaces.list(house);
    expect(after.map((space) => space.id)).toEqual(["awake", "sleep", "off"]);
    expect(after[1]?.actions).toEqual(dim);
  });

  test("saves made at the same time are all kept", async () => {
    const spaces = createSpaces(memoryStore());
    await Promise.all(["A", "B", "C"].map((title) => spaces.save(house, { title, actions: dim })));
    expect((await spaces.list(house)).map((space) => space.title)).toEqual(["Awake", "Sleep", "All off", "A", "B", "C"]);
  });

  test("a failed save does not block the next one", async () => {
    const spaces = createSpaces(memoryStore());
    await expect(spaces.save(house, { id: "missing", title: "X", actions: dim })).rejects.toThrow("no space matches that id");
    expect((await spaces.save(house, { title: "Y", actions: dim })).title).toBe("Y");
  });

  test("refuses a room that does not exist", async () => {
    await expect(createSpaces(memoryStore()).save(house, { title: "X", actions: [{ roomId: "gone", on: true }] })).rejects.toThrow("no room matches that id");
  });

  test("deletes a custom space but not a preset", async () => {
    const spaces = createSpaces(memoryStore());
    const { id } = await spaces.save(house, { title: "Dinner", actions: dim });
    await spaces.remove(house, id);
    expect(await spaces.list(house)).toEqual(defaultSpaces(house));
    await expect(spaces.remove(house, "sleep")).rejects.toThrow("Sleep is a preset and cannot be deleted");
    await expect(spaces.remove(house, id)).rejects.toThrow("no space matches that id");
  });
});

describe("spaces in a house with zones", () => {
  const zoned: House = { ...house, rooms: [...house.rooms, { id: "zone-all", kind: "zone", name: "Apartment", groupedLightId: "group-zone", lightIds: ["bath-a", "kitchen-a"] }] };

  test("plan, save, and describe rooms only, so no light is written twice", () => {
    expect(defaultSpaces(zoned)).toEqual(defaultSpaces(house));
    for (const space of defaultSpaces(house)) expect(planSpace(space.actions, zoned)).toEqual(planSpace(space.actions, house));
    expect(captureActions(zoned)).toEqual(captureActions(house));
    expect(describeActions([{ home: true, on: false }], zoned)).toBe("Every room off.");
  });

  test("a space cannot name a zone", async () => {
    await expect(createSpaces(memoryStore()).save(zoned, { title: "X", actions: [{ roomId: "zone-all", on: false }] })).rejects.toThrow("no room matches");
  });
});

describe("spaces.json", () => {
  test("a missing file reads as nothing stored", async () => {
    expect(await fileSpaceStore(join(await folder(), "spaces.json")).read()).toBeNull();
  });

  test("reads back what it wrote, private and with no temporary file left", async () => {
    const dir = await folder();
    const path = join(dir, "better-hue-lights", "spaces.json");
    await fileSpaceStore(path).write(defaultSpaces(house));
    expect(await fileSpaceStore(path).read()).toEqual(defaultSpaces(house));
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(join(dir, "better-hue-lights"))).toEqual(["spaces.json"]);
  });

  test.each([
    ["broken JSON", "{"],
    ["an action with no target", JSON.stringify([{ id: "a", title: "A", detail: "", actions: [{ on: true }] }])],
    ["an action with two targets", JSON.stringify([{ id: "a", title: "A", detail: "", actions: [{ home: true, roomId: "r", on: true }] }])],
  ])("%s is an error, so a save cannot replace the file", async (_name, text) => {
    const path = join(await folder(), "spaces.json");
    await writeFile(path, text);
    await expect(createSpaces(fileSpaceStore(path)).save(house, { title: "X", actions: [{ home: true, on: false }] })).rejects.toThrow("spaces.json");
    expect(await Bun.file(path).text()).toBe(text);
  });
});

function folder(): Promise<string> {
  return mkdtemp(join(tmpdir(), "hue-spaces-"));
}

function memoryStore(): SpaceStore {
  let stored: Space[] | null = null;
  return {
    read: async () => stored,
    write: async (spaces) => {
      stored = spaces;
    },
  };
}
