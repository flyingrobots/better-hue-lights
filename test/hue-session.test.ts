import { describe, expect, test } from "bun:test";
import { createSession } from "../src/hue-session.ts";
import type { Credentials } from "../src/credentials.ts";

const credentials: Credentials = {
  bridgeHost: "bridge.example",
  bridgeId: "001788FFFE123456",
  applicationKey: "secret-application-key",
  clientKey: "secret-client-key",
};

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

const scenes = JSON.stringify({
  errors: [],
  data: [
    {
      id: "scene-1",
      metadata: { name: "Energize" },
      group: { rid: "room-kitchen", rtype: "room" },
      status: { active: "inactive" },
    },
    {
      id: "scene-2",
      metadata: { name: "Night" },
      group: { rid: "room-kitchen", rtype: "room" },
      status: { active: "inactive" },
    },
  ],
});

const zigbee = JSON.stringify({
  errors: [],
  data: [{ owner: { rid: "device-1", rtype: "device" }, status: "connected" }],
});

function lights(on: boolean, brightness: number): string {
  return JSON.stringify({
    errors: [],
    data: [
      {
        id: "light-a",
        owner: { rid: "device-1", rtype: "device" },
        metadata: { name: "Counter" },
        on: { on },
        dimming: { brightness },
      },
    ],
  });
}

function recordingSession(clock: { now: number }) {
  const calls: string[] = [];
  let lightBody = lights(true, 70);
  const session = createSession(
    credentials,
    async (call) => {
      calls.push(`${call.method} ${call.path}`);
      if (call.method === "GET" && call.path === "/clip/v2/resource/room") return rooms;
      if (call.method === "GET" && call.path === "/clip/v2/resource/light") return lightBody;
      if (call.method === "GET" && call.path === "/clip/v2/resource/scene") return scenes;
      if (call.method === "GET" && call.path === "/clip/v2/resource/zigbee_connectivity") return zigbee;
      return JSON.stringify({ errors: [], data: [] });
    },
    () => clock.now,
  );
  return {
    session,
    calls,
    setLights(on: boolean, brightness: number) {
      lightBody = lights(on, brightness);
    },
  };
}

describe("hue session cache", () => {
  test("a second snapshot inside 60 seconds does not reread the bridge", async () => {
    const clock = { now: 1_000 };
    const bridge = recordingSession(clock);
    await bridge.session.snapshot();
    clock.now = 60_999;
    const house = await bridge.session.snapshot();
    expect(house.lights[0]?.name).toBe("Counter");
    expect(bridge.calls).toEqual([
      "GET /clip/v2/resource/room",
      "GET /clip/v2/resource/zone",
      "GET /clip/v2/resource/light",
      "GET /clip/v2/resource/scene",
      "GET /clip/v2/resource/zigbee_connectivity",
      "GET /clip/v2/resource/bridge_home",
    ]);
  });

  test("a fresh snapshot rereads rooms, zones, lights, scenes, and Zigbee", async () => {
    const clock = { now: 1_000 };
    const bridge = recordingSession(clock);
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    await bridge.session.snapshot({ fresh: true });
    expect(bridge.calls).toEqual([
      "GET /clip/v2/resource/room",
      "GET /clip/v2/resource/zone",
      "GET /clip/v2/resource/light",
      "GET /clip/v2/resource/scene",
      "GET /clip/v2/resource/zigbee_connectivity",
      "GET /clip/v2/resource/bridge_home",
    ]);
  });

  test("an expired snapshot rereads the bridge", async () => {
    const clock = { now: 1_000 };
    const bridge = recordingSession(clock);
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    clock.now = 61_000;
    await bridge.session.snapshot();
    expect(bridge.calls).toContain("GET /clip/v2/resource/scene");
    expect(bridge.calls).toContain("GET /clip/v2/resource/room");
  });

  test("a light reread keeps the zones and marks a recalled zone scene active", async () => {
    const list = (data: unknown[]) => JSON.stringify({ errors: [], data });
    const light = JSON.parse(lights(true, 70)).data[0].id;
    const session = createSession(credentials, async (call) => {
      if (call.path.endsWith("/room")) return rooms;
      if (call.path.endsWith("/zone")) return list([{ id: "zone-w", metadata: { name: "Work" }, children: [{ rid: light, rtype: "light" }], services: [] }]);
      if (call.path.endsWith("/light")) return lights(true, 70);
      if (call.path.endsWith("/scene")) return list(["focus", "calm"].map((id) => ({ id, metadata: { name: id }, group: { rid: "zone-w", rtype: "zone" }, status: { active: id === "calm" ? "static" : "inactive" } })));
      return list([]);
    });
    await session.snapshot();
    const house = await session.refreshLights("focus");
    expect(house.rooms.at(-1)).toMatchObject({ kind: "zone", name: "Work", lightIds: [light] });
    expect(house.scenes.map((scene) => [scene.id, scene.active])).toEqual([["focus", true], ["calm", false]]);
  });

  test("refreshLights rereads only lights and keeps the recalled scene active", async () => {
    const clock = { now: 1_000 };
    const bridge = recordingSession(clock);
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    bridge.setLights(false, 40);
    const recalled = await bridge.session.refreshLights("scene-1");
    expect(bridge.calls).toEqual(["GET /clip/v2/resource/light"]);
    expect(recalled.lights[0]?.on).toBe(false);
    expect(recalled.lights[0]?.brightness).toBe(40);
    expect(recalled.scenes.find((scene) => scene.id === "scene-1")?.active).toBe(true);
    expect(recalled.scenes.find((scene) => scene.id === "scene-2")?.active).toBe(false);

    bridge.calls.length = 0;
    bridge.setLights(true, 55);
    const later = await bridge.session.refreshLights();
    expect(bridge.calls).toEqual(["GET /clip/v2/resource/light"]);
    expect(later.lights[0]?.brightness).toBe(55);
    expect(later.scenes.find((scene) => scene.id === "scene-1")?.active).toBe(true);
  });

  test("a scene recalled dynamically stays dynamic through later light rereads", async () => {
    const bridge = recordingSession({ now: 1_000 });
    await bridge.session.snapshot();
    await bridge.session.refreshLights("scene-1", true);
    const later = await bridge.session.refreshLights();
    expect(later.scenes.map((scene) => [scene.id, scene.dynamic])).toEqual([["scene-1", true], ["scene-2", false]]);
  });
});

describe("hue session live events", () => {
  test("an event changes the cached house without a bridge read", async () => {
    const bridge = recordingSession({ now: 1_000 });
    await bridge.session.snapshot();
    bridge.calls.length = 0;
    bridge.session.applyEvents([{ kind: "light", id: "light-a", brightness: 12 }]);
    expect((await bridge.session.snapshot()).lights[0]?.brightness).toBe(12);
    expect(bridge.calls).toEqual([]);
  });

  test("an event before the first read has nothing to change", () => {
    expect(recordingSession({ now: 1_000 }).session.applyEvents([{ kind: "light", id: "light-a", on: false }])).toBeNull();
  });

  test("a light reread keeps the reachability an event reported", async () => {
    const bridge = recordingSession({ now: 1_000 });
    await bridge.session.snapshot();
    bridge.session.applyEvents([{ kind: "zigbee", deviceId: "device-1", reachable: false }]);
    expect((await bridge.session.refreshLights()).lights[0]?.reachable).toBe(false);
  });

  test("an event that arrives during a slow read is not lost to the older answer", async () => {
    const bridge = recordingSession({ now: 1_000 });
    await bridge.session.snapshot();
    const reading = bridge.session.refreshLights();
    bridge.session.applyEvents([{ kind: "light", id: "light-a", on: false }]);
    expect((await reading).lights[0]?.on).toBe(false);
  });

  test("each change raises the revision and a repeat does not", async () => {
    const bridge = recordingSession({ now: 1_000 });
    const first = (await bridge.session.snapshot()).revision ?? 0;
    const changed = bridge.session.applyEvents([{ kind: "light", id: "light-a", on: false }]);
    const repeated = bridge.session.applyEvents([{ kind: "light", id: "light-a", on: false }]);
    expect(changed?.revision).toBeGreaterThan(first);
    expect(repeated?.revision).toBe(changed?.revision ?? -1);
  });
});
