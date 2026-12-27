import { describe, expect, spyOn, test } from "bun:test";
import type { House, HouseLight } from "../src/house.ts";
import { createHouseFeed } from "../src/house-feed.ts";
import { applyHouseEvents } from "../src/house-events.ts";
import type { BridgeEvent, BridgeEventHandlers } from "../src/hue-events.ts";
import { createClock } from "./support/clock.ts";
import { EMBERS } from "./support/recipes.ts";

const lamp: HouseLight = { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true };
const start: House = {
  homeGroupedLightId: null,
  rooms: [{ id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] }],
  lights: [lamp],
  scenes: [],
};

describe("house feed", () => {
  test("a new browser gets the whole house first", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    expect(browser.messages()).toEqual([{ event: "house", data: { ...start, revision: 0 } }]);
  });

  test("a burst of events becomes one patch per 100 ms", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    for (let step = 1; step <= 25; step += 1) {
      rig.events({ kind: "light", id: "light-a", brightness: step });
      await rig.clock.advance(10);
    }
    await rig.clock.advance(100);
    const patches = browser.messages();
    expect(patches.map((entry) => entry.event)).toEqual(["patch", "patch", "patch"]);
    expect(patches.at(-1)?.data).toMatchObject({ lights: [{ id: "light-a", brightness: 25 }], scenes: [] });
  });

  test("every open browser gets the patch", async () => {
    const rig = createRig();
    const browsers = [rig.browse(), rig.browse()];
    await rig.clock.advance(0);
    for (const browser of browsers) browser.clear();
    rig.events({ kind: "light", id: "light-a", on: false });
    await rig.clock.advance(100);
    expect(browsers.map((browser) => browser.messages().length)).toEqual([1, 1]);
    expect(rig.connections()).toBe(1);
  });

  test("an idle stream gets a comment every 25 seconds", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    await rig.clock.advance(75_000);
    expect(browser.text()).toBe(": keepalive\n\n: keepalive\n\n: keepalive\n\n");
  });

  test("reconnecting to the bridge rereads it and sends what was missed", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    rig.setBridge({ ...start, lights: [{ ...lamp, on: false }] });
    rig.reconnect();
    await rig.clock.advance(100);
    expect(browser.messages()).toMatchObject([{ event: "patch", data: { lights: [{ id: "light-a", on: false }] } }]);
  });

  test("an added scene sends the whole house again", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    rig.setBridge({ ...start, scenes: [{ id: "scene-b", name: "New", roomId: "room-k", roomName: "Kitchen", colors: [], allocation: [], brightness: 10, mirek: null, active: false, hasPalette: false, dynamic: false }] });
    rig.events({ kind: "structure" });
    await rig.clock.advance(1_000);
    expect(browser.messages().map((entry) => entry.event)).toEqual(["house"]);
  });

  test("a room reported off while its lamp shows on rereads the lights", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    rig.setBridge({ ...start, lights: [{ ...lamp, on: false }] });
    rig.events({ kind: "grouped_light", id: "group-k", on: false });
    await rig.clock.advance(2_000);
    expect(rig.lightReads()).toBe(1);
    expect(browser.messages()).toMatchObject([{ event: "patch", data: { lights: [{ on: false }] } }]);
  });

  test("a room and its lamps that agree cost no extra read", async () => {
    const rig = createRig();
    rig.browse();
    await rig.clock.advance(0);
    rig.events({ kind: "grouped_light", id: "group-k", on: false }, { kind: "light", id: "light-a", on: false });
    await rig.clock.advance(2_000);
    expect(rig.lightReads()).toBe(0);
  });

  test("a browser that connects while the bridge is away gets the house once it is back", async () => {
    const rig = createRig();
    rig.setBridge(null);
    const browser = rig.browse();
    await rig.clock.advance(0);
    expect(browser.messages()).toEqual([]);
    rig.setBridge(start);
    rig.reconnect();
    await rig.clock.advance(100);
    expect(browser.messages().map((entry) => entry.event)).toEqual(["house"]);
  });

  test("tells every browser when an effect starts or ends", async () => {
    const rig = createRig();
    const browser = rig.browse();
    rig.feed.sendAnimation(null);
    await rig.clock.advance(0);
    expect(browser.messages().map((entry) => entry.event)).toEqual(["house"]);
    browser.clear();
    const activeAnimation = { roomId: "room-k", room: "Kitchen", animation: "tide" as const };
    rig.feed.sendAnimation(activeAnimation);
    rig.feed.sendAnimation(null);
    await rig.clock.advance(0);
    expect(browser.messages()).toEqual([{ event: "animation", data: { activeAnimation } }, { event: "animation", data: { activeAnimation: null } }]);
  });

  test("tells every browser about the light pattern", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    const activeSpatial = { stageId: "room-k", stage: "Kitchen", kind: "room" as const, shader: "wave" as const, speed: 1, intensity: 1, mode: "writes" as const, seed: 7, time: 0, lightIds: ["light-a"] };
    rig.feed.sendSpatial(activeSpatial);
    rig.feed.sendSpatial(null);
    await rig.clock.advance(0);
    expect(browser.messages()).toEqual([{ event: "spatial", data: { activeSpatial } }, { event: "spatial", data: { activeSpatial: null } }]);
  });

  test("shows a recipe to every browser that has its house, and counts them", async () => {
    const rig = createRig();
    const browsers = [rig.browse(), rig.browse()];
    expect(rig.feed.sendPreview(EMBERS)).toBe(0);
    await rig.clock.advance(0);
    for (const browser of browsers) browser.clear();
    expect(rig.feed.sendPreview(EMBERS)).toBe(2);
    rig.feed.sendPatterns([EMBERS]);
    await rig.clock.advance(0);
    for (const browser of browsers) expect(browser.messages()).toEqual([{ event: "pattern_preview", data: { recipe: EMBERS } }, { event: "patterns", data: { patterns: [EMBERS] } }]);
    await browsers[0]!.close();
    expect(rig.feed.sendPreview(EMBERS)).toBe(1);
  });

  // Oracle: with the signal hidden, nothing has changed, so there is nothing to send.
  test("sends nothing about a lamp that only signals, and everything about the others", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    browser.clear();
    rig.setSteady((house) => ({ ...house, lights: house.lights.map((light) => (light.id === lamp.id ? lamp : light)) }));
    rig.events({ kind: "light", id: "light-a", brightness: 80 });
    await rig.clock.advance(100);
    expect(browser.messages()).toEqual([]);
    const late = rig.browse();
    await rig.clock.advance(100);
    expect(late.messages()).toMatchObject([{ event: "house", data: { lights: [{ brightness: 70 }] } }]);
    rig.setSteady((house) => house);
    rig.events({ kind: "light", id: "light-a", brightness: 20 });
    await rig.clock.advance(100);
    expect(browser.messages()).toMatchObject([{ event: "patch", data: { lights: [{ brightness: 20 }] } }]);
  });

  test("a closed browser stops receiving", async () => {
    const rig = createRig();
    const browser = rig.browse();
    await rig.clock.advance(0);
    await browser.close();
    expect(rig.feed.browsers()).toBe(0);
    rig.events({ kind: "light", id: "light-a", on: false });
    await rig.clock.advance(100);
    expect(browser.messages()).toHaveLength(1);
  });
});

describe("what the health diary is told", () => {
  const drop: BridgeEvent = { kind: "zigbee", deviceId: "device-a", reachable: false };
  const back: BridgeEvent = { kind: "zigbee", deviceId: "device-a", reachable: true };

  test("the whole house at the start, and a lamp that drops, with no page open", async () => {
    const rig = createRig();
    rig.feed.follow();
    rig.reconnect();
    await rig.clock.advance(0);
    expect(rig.seen()).toEqual([true]);
    rig.events(drop);
    expect(rig.seen()).toEqual([true, false]);
  });

  test("a drop and a return that arrive together, one after the other", async () => {
    const rig = createRig();
    rig.feed.follow();
    rig.reconnect();
    await rig.clock.advance(0);
    rig.events(drop, back);
    expect(rig.seen()).toEqual([true, false, true]);
  });

  test("a lamp that changed while the bridge was away", async () => {
    const rig = createRig();
    rig.feed.follow();
    rig.reconnect();
    await rig.clock.advance(0);
    rig.setBridge({ ...start, lights: [{ ...lamp, reachable: false }] });
    rig.reconnect();
    await rig.clock.advance(0);
    expect(rig.seen()).toEqual([true, false]);
  });

  test("nothing about a change of light", async () => {
    const rig = createRig();
    rig.feed.follow();
    rig.reconnect();
    await rig.clock.advance(0);
    rig.events({ kind: "light", id: "light-a", on: false });
    await rig.clock.advance(100);
    expect(rig.seen()).toEqual([true]);
  });

  test("the pages share the connection that was there before them", async () => {
    const rig = createRig();
    rig.feed.follow();
    rig.browse();
    rig.browse();
    await rig.clock.advance(0);
    expect(rig.connections()).toBe(1);
  });

  // Oracle: a server that starts before its bridge is paired gets the connection from the first page after pairing.
  test("a start without a paired bridge leaves the connection to the first page", async () => {
    const rig = createRig();
    rig.setPaired(false);
    expect(() => rig.feed.follow()).toThrow("not paired");
    expect(rig.connections()).toBe(0);
    rig.setPaired(true);
    rig.browse();
    await rig.clock.advance(0);
    expect(rig.connections()).toBe(1);
  });
});

describe("a browser whose stream is already closed", () => {
  const gone = new TypeError("Invalid state: Controller is already closed");

  test("does not keep a message from the browsers after it", async () => {
    const rig = createRig();
    const browsers = [rig.browse(), rig.browse(), rig.browse()];
    await rig.clock.advance(0);
    for (const browser of browsers) browser.clear();
    const enqueue = spyOn(ReadableStreamDefaultController.prototype, "enqueue").mockImplementationOnce(() => {
      throw gone;
    });
    try {
      rig.feed.sendAnimation(null);
      expect(rig.feed.browsers()).toBe(2);
      rig.events({ kind: "light", id: "light-a", on: false });
      await rig.clock.advance(100);
    } finally {
      enqueue.mockRestore();
    }
    expect(browsers.map((browser) => browser.messages().map(({ event }) => event))).toEqual([[], ["animation", "patch"], ["animation", "patch"]]);
  });

  test("can be cut off for falling behind", async () => {
    const rig = createRig();
    // Nobody reads this one, so its backlog fills up.
    rig.feed.subscribe();
    const reading = rig.browse();
    await rig.clock.advance(0);
    const close = spyOn(ReadableStreamDefaultController.prototype, "close").mockImplementationOnce(() => {
      throw gone;
    });
    try {
      for (let sent = 0; sent < 70; sent += 1) {
        rig.feed.sendAnimation(null);
        await rig.clock.advance(0);
      }
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      close.mockRestore();
    }
    expect(rig.feed.browsers()).toBe(1);
    expect(reading.messages().filter(({ event }) => event === "animation")).toHaveLength(70);
  });
});

/** An in-memory bridge session with the same promises as the real one. */
function createRig() {
  const clock = createClock();
  let bridge: House | null = start;
  let cached: House | null = null;
  let revision = 0;
  let lightReads = 0;
  let connections = 0;
  let handlers: BridgeEventHandlers | null = null;
  let paired = true;
  const seen: Array<boolean | null | undefined> = [];
  let steady = (house: House): House => house;
  const store = (house: House): House => {
    cached = { ...house, revision };
    revision += 1;
    return cached;
  };
  const session = {
    snapshot: async (options?: { fresh?: boolean }) => {
      if (cached !== null && options?.fresh !== true) return cached;
      if (bridge === null) throw new Error("bridge is away");
      return store(bridge);
    },
    refreshLights: async () => {
      lightReads += 1;
      if (bridge === null) throw new Error("bridge is away");
      return store(bridge);
    },
    applyEvents: (events: readonly BridgeEvent[]) => {
      if (cached === null) return null;
      const next = applyHouseEvents(cached, events, new Map([["light-a", "device-a"]]));
      return next === cached ? cached : store(next);
    },
  };
  const feed = createHouseFeed({
    session: () => {
      if (!paired) throw new Error("not paired");
      return session;
    },
    connect: (given) => {
      connections += 1;
      handlers = given;
    },
    seen: (house) => void seen.push(house.lights[0]?.reachable),
    steady: (house) => steady(house),
    present: (house) => house,
    setTimer: clock.setTimer,
    log: () => undefined,
  });
  return {
    clock,
    feed,
    connections: () => connections,
    lightReads: () => lightReads,
    /** Whether the lamp answered, each time the diary was told. */
    seen: () => seen,
    setPaired: (next: boolean) => {
      paired = next;
    },
    setSteady: (next: (house: House) => House) => {
      steady = next;
    },
    setBridge: (house: House | null) => {
      bridge = house;
    },
    events: (...events: BridgeEvent[]) => handlers?.onEvents(events),
    reconnect: () => handlers?.onConnected(),
    browse: () => {
      const reader = feed.subscribe().getReader();
      const decoder = new TextDecoder();
      let text = "";
      const pump = async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          text += decoder.decode(value, { stream: true });
        }
      };
      void pump();
      return {
        text: () => text,
        clear: () => {
          text = "";
        },
        close: () => reader.cancel(),
        messages: () =>
          text
            .split("\n\n")
            .filter((block) => block.startsWith("event: "))
            .map((block) => {
              const [event = "", data = ""] = block.split("\n");
              return { event: event.slice(7), data: JSON.parse(data.slice(6)) as Record<string, unknown> };
            }),
      };
    },
  };
}
