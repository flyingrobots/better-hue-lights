import { describe, expect, test } from "bun:test";
import { parseEntertainmentAreas, parseHouse, resolveEntertainmentArea, resolveRoom, resolveScene } from "../src/house.ts";

const rooms = JSON.stringify({
  errors: [],
  data: [
    {
      id: "room-kitchen",
      metadata: { name: "Kitchen" },
      children: [{ rid: "device-1", rtype: "device" }],
      services: [{ rid: "group-kitchen", rtype: "grouped_light" }],
    },
  ],
});

const lights = JSON.stringify({
  errors: [],
  data: [
    {
      id: "light-a",
      owner: { rid: "device-1", rtype: "device" },
      metadata: { name: "Counter" },
      on: { on: true },
      dimming: { brightness: 70 },
    },
  ],
});

const scenes = JSON.stringify({
  errors: [],
  data: [
    {
      id: "scene-1",
      metadata: { name: "Energize" },
      group: { rid: "room-kitchen", rtype: "room" },
    },
  ],
});

describe("house model", () => {
  test("places a light and a scene in their room", () => {
    const house = parseHouse(rooms, lights, scenes);
    expect(house.rooms[0]?.lightIds).toEqual(["light-a"]);
    expect(house.lights[0]?.roomName).toBe("Kitchen");
    expect(house.scenes[0]?.roomName).toBe("Kitchen");
    expect(resolveRoom("kitchen", house).groupedLightId).toBe("group-kitchen");
    expect(house.lights[0]?.xy).toBeNull();
    expect(house.lights[0]?.reachable).toBeNull();
  });

  test("reads color, temperature, and Zigbee reach from the bridge payload", () => {
    const colored = JSON.stringify({
      errors: [],
      data: [
        {
          id: "light-a",
          owner: { rid: "device-1", rtype: "device" },
          metadata: { name: "Counter" },
          on: { on: true },
          dimming: { brightness: 70 },
          color: { xy: { x: 0.4, y: 0.3 } },
          color_temperature: {
            mirek: 320,
            mirek_valid: true,
            mirek_schema: { mirek_minimum: 153, mirek_maximum: 500 },
          },
        },
      ],
    });
    const zigbee = JSON.stringify({
      errors: [],
      data: [{ owner: { rid: "device-1", rtype: "device" }, status: "connectivity_issue" }],
    });
    const house = parseHouse(rooms, colored, scenes, zigbee);
    expect(house.lights[0]?.xy).toEqual({ x: 0.4, y: 0.3 });
    expect(house.lights[0]?.mirek).toBe(320);
    expect(house.lights[0]?.mirekMin).toBe(153);
    expect(house.lights[0]?.reachable).toBe(false);
  });

  test("a scene has a palette when it names two or more colors", () => {
    const color = { color: { xy: { x: 0.4, y: 0.4 } }, dimming: { brightness: 100 } };
    const read = (palette: unknown) => parseHouse(rooms, lights, sceneList({ palette })).scenes[0]?.hasPalette;
    expect(read({ color: [color, color] })).toBe(true);
    expect(read({ color: [color] })).toBe(false);
    expect(read({ color: [], color_temperature: [{ color_temperature: { mirek: 300 }, dimming: { brightness: 100 } }] })).toBe(false);
    expect(read(undefined)).toBe(false);
  });

  test("a scene is dynamic only while the bridge is moving its palette", () => {
    const read = (active: string) => {
      const scene = parseHouse(rooms, lights, sceneList({ status: { active } })).scenes[0];
      return [scene?.active, scene?.dynamic];
    };
    expect(read("dynamic_palette")).toEqual([true, true]);
    expect(read("static")).toEqual([true, false]);
    expect(read("inactive")).toEqual([false, false]);
  });

  test("reads the bridge home grouped light", () => {
    const bridgeHome = JSON.stringify({
      errors: [],
      data: [
        {
          id: "home-1",
          type: "bridge_home",
          services: [
            { rid: "group-home", rtype: "grouped_light" },
            { rid: "motion-home", rtype: "grouped_motion" },
          ],
        },
      ],
    });
    const house = parseHouse(rooms, lights, scenes, undefined, bridgeHome);
    expect(house.homeGroupedLightId).toBe("group-home");
  });

  test("leaves the home grouped light empty when the bridge omits it", () => {
    const house = parseHouse(rooms, lights, scenes);
    expect(house.homeGroupedLightId).toBeNull();
  });
});

describe("light capabilities", () => {
  const gamut = { red: { x: 0.675, y: 0.322 }, green: { x: 0.409, y: 0.518 }, blue: { x: 0.167, y: 0.04 } };
  const dimming = { brightness: 70 };
  const color = { xy: { x: 0.4, y: 0.3 } };
  const color_temperature = { mirek: 320, mirek_schema: { mirek_minimum: 153, mirek_maximum: 454 } };
  const read = (services: Record<string, unknown>) => {
    const light = { id: "light-a", metadata: { name: "Lamp" }, on: { on: true }, ...services };
    return parseHouse(rooms, JSON.stringify({ errors: [], data: [light] }), scenes).lights[0]!;
  };

  test.each([
    ["switch", false, {}],
    ["dimmable", true, { dimming }],
    ["white_ambiance", true, { dimming, color_temperature }],
    ["color", true, { dimming, color_temperature, color }],
    ["color", true, { dimming, color }],
    ["gradient", true, { dimming, color_temperature, color, gradient: { points: [], points_capable: 5 } }],
  ] as const)("reads a %s light, dimmable %p, from the services it has", (capabilities, dimmable, services) => {
    expect(read(services)).toMatchObject({ capabilities, dimmable });
  });

  test("a color temperature without a range is not a warmth control", () => {
    expect(read({ dimming, color_temperature: { mirek: 320 } }).capabilities).toBe("dimmable");
  });

  test("keeps the bulb's own gamut triangle and its type", () => {
    expect(read({ dimming, color: { ...color, gamut, gamut_type: "B" } })).toMatchObject({ gamut, gamutType: "B" });
  });

  // The bridge leaves the gamut out for a bulb that does not report it properly.
  test("a color bulb that reports no gamut has none", () => {
    expect(read({ dimming, color: { ...color, gamut_type: "other" } })).toMatchObject({ gamut: null, gamutType: "other" });
    expect(read({ dimming })).toMatchObject({ gamut: null, gamutType: null });
  });

  test("lists the effects without no_effect", () => {
    expect(read({ dimming, effects: { effect_values: ["no_effect", "candle", "fire"], status: "no_effect" } }).effects).toEqual(["candle", "fire"]);
    expect(read({ dimming }).effects).toEqual([]);
  });

  test.each([
    ["the effect the bulb runs", { effects: { effect_values: ["no_effect", "candle"], status: "candle" } }, "candle"],
    ["none for no_effect", { effects: { effect_values: ["no_effect", "candle"], status: "no_effect" } }, null],
    ["none without a status", { effects: { effect_values: ["no_effect", "candle"] } }, null],
    ["none for a bulb without effects", {}, null],
  ])("reads %s", (_name, services, activeEffect) => {
    expect(read({ dimming, ...services }).activeEffect).toBe(activeEffect);
  });
});

describe("zones", () => {
  const list = (data: unknown[]) => JSON.stringify({ errors: [], data });
  const lamp = (id: string, device: string) => ({ id, owner: { rid: device, rtype: "device" }, metadata: { name: id }, on: { on: true } });
  const twoRooms = list([
    { id: "room-kitchen", metadata: { name: "Kitchen" }, children: [{ rid: "device-1", rtype: "device" }], services: [] },
    { id: "room-living", metadata: { name: "Living room" }, children: [{ rid: "device-2", rtype: "device" }], services: [] },
  ]);
  const zones = list([
    {
      id: "zone-down",
      metadata: { name: "Living + Kitchen" },
      children: [{ rid: "light-c", rtype: "light" }, { rid: "device-1", rtype: "device" }],
      services: [{ rid: "motion", rtype: "grouped_motion" }, { rid: "group-down", rtype: "grouped_light" }],
    },
    { id: "zone-kitchen", metadata: { name: "Kitchen" }, children: [{ rid: "light-a", rtype: "light" }] },
  ]);
  const relax = (id: string, rid: string, rtype: string) => ({ id, metadata: { name: "Relax" }, group: { rid, rtype } });
  const house = parseHouse(
    twoRooms,
    list([lamp("light-a", "device-1"), lamp("light-b", "device-1"), lamp("light-c", "device-2")]),
    list([relax("in-room", "room-kitchen", "room"), relax("in-zone", "zone-kitchen", "zone"), relax("lost", "gone", "zone")]),
    undefined,
    undefined,
    zones,
  );

  test("follow the rooms, with lights named directly or through their device", () => {
    expect(house.rooms.map((room) => [room.kind, room.name, room.groupedLightId, room.lightIds])).toEqual([
      ["room", "Kitchen", null, ["light-a", "light-b"]],
      ["room", "Living room", null, ["light-c"]],
      ["zone", "Living + Kitchen", "group-down", ["light-a", "light-b", "light-c"]],
      ["zone", "Kitchen", null, ["light-a"]],
    ]);
  });

  test("leave each light in its own room", () => {
    expect(house.lights.map((light) => light.roomName)).toEqual(["Kitchen", "Kitchen", "Living room"]);
  });

  test("own their scenes by id, so a room of the same name keeps its own", () => {
    expect(house.scenes.map((scene) => [scene.roomId, scene.roomName])).toEqual([["room-kitchen", "Kitchen"], ["zone-kitchen", "Kitchen"], [null, null]]);
    expect(resolveScene("relax", house, resolveRoom("zone-kitchen", house)).id).toBe("in-zone");
  });

  test("give way to a room when a name fits both", () => {
    expect(resolveRoom("kitchen", house).id).toBe("room-kitchen");
    expect(resolveRoom("living", house).id).toBe("room-living");
    expect(resolveRoom("living + kitchen", house).id).toBe("zone-down");
  });

  test("two rooms of the same name are still refused", () => {
    expect(() => resolveRoom("kitchen", { ...house, rooms: [house.rooms[0]!, house.rooms[0]!] })).toThrow("several rooms");
  });
});

describe("entertainment areas", () => {
  // The shape the bridge answers with, cut down to one of its channels.
  const area = (id: string, name: string, status: string) => ({
    id,
    type: "entertainment_configuration",
    metadata: { name },
    status,
    configuration_type: "music",
    channels: [{ channel_id: 3, position: { x: 0.34577, y: -0.03068, z: 0.45489 }, members: [{ service: { rtype: "entertainment", rid: "ent-1" }, index: 0 }] }],
    light_services: [{ rtype: "light", rid: "light-a" }],
  });
  const areas = parseEntertainmentAreas(JSON.stringify({ errors: [], data: [area("area-1", "Dining Table", "inactive"), area("area-2", "Music area", "active")] }));

  test("list their channels with a position in the room", () => {
    expect(areas[0]).toEqual({
      id: "area-1",
      name: "Dining Table",
      type: "music",
      active: false,
      channels: [{ id: 3, position: { x: 0.34577, y: -0.03068, z: 0.45489 }, serviceIds: ["ent-1"] }],
      lightIds: ["light-a"],
    });
    expect(areas[1]?.active).toBe(true);
  });

  test("are found by id or by part of the name", () => {
    expect(resolveEntertainmentArea("area-2", areas).name).toBe("Music area");
    expect(resolveEntertainmentArea("dining", areas).id).toBe("area-1");
    expect(() => resolveEntertainmentArea("attic", areas)).toThrow("no entertainment area matches attic");
  });
});

function sceneList(extra: Record<string, unknown>): string {
  return JSON.stringify({ errors: [], data: [{ id: "scene-1", metadata: { name: "Soho" }, group: { rid: "room-kitchen", rtype: "room" }, ...extra }] });
}
