import { describe, expect, test } from "bun:test";
import { createSseReader, parseBridgeEvents, subscribeBridgeEvents, type BridgeEvent, type StreamHandlers } from "../src/hue-events.ts";
import { createClock } from "./support/clock.ts";

function message(type: string, ...data: object[]): string {
  return JSON.stringify([{ creationtime: "2026-12-26T06:48:20Z", id: "6f0e", type, data }]);
}

describe("SSE framing", () => {
  test("reads the bridge greeting and an event with its id line", () => {
    const read = createSseReader();
    expect(read(": hi\n\n")).toEqual([]);
    expect(read('id: 1798267700:0\ndata: [{"a":1}]\n\n')).toEqual(['[{"a":1}]']);
  });

  test("waits for the blank line when an event arrives in pieces", () => {
    const read = createSseReader();
    expect(read("id: 1:0\nda")).toEqual([]);
    expect(read("ta: [1,")).toEqual([]);
    expect(read("2]\n")).toEqual([]);
    expect(read("\n")).toEqual(["[1,2]"]);
  });

  test("reads several events from one chunk", () => {
    expect(createSseReader()("data: 1\n\ndata: 2\n\n")).toEqual(["1", "2"]);
  });

  // Oracle: the WHATWG event stream format joins repeated data lines with a newline and accepts CRLF.
  test("joins repeated data lines and accepts CRLF", () => {
    expect(createSseReader()("data: [1,\r\ndata: 2]\r\n\r\n")).toEqual(["[1,\n2]"]);
  });
});

describe("bridge event payloads", () => {
  test("a light update carries only the fields that changed", () => {
    expect(parseBridgeEvents(message("update", { id: "light-a", type: "light", on: { on: false } }))).toEqual([
      { kind: "light", id: "light-a", on: false },
    ]);
  });

  test("a light switched to white reports its warmth and xy", () => {
    const data = {
      id: "light-a",
      type: "light",
      dimming: { brightness: 41.5 },
      color: { xy: { x: 0.46, y: 0.41 } },
      color_temperature: { mirek: 370, mirek_valid: true },
    };
    expect(parseBridgeEvents(message("update", data))).toEqual([
      { kind: "light", id: "light-a", brightness: 41.5, xy: { x: 0.46, y: 0.41 }, mirek: 370 },
    ]);
  });

  test("a light switched to a color reports no warmth", () => {
    const data = { id: "light-a", type: "light", color: { xy: { x: 0.2, y: 0.1 } }, color_temperature: { mirek: null, mirek_valid: false } };
    expect(parseBridgeEvents(message("update", data))).toEqual([{ kind: "light", id: "light-a", xy: { x: 0.2, y: 0.1 }, mirek: null }]);
  });

  // Recorded shape: the bridge reports an effect on its own, and names it twice.
  test.each([
    ["starts", "candle", "candle"],
    ["ends", "no_effect", null],
  ])("a bulb effect that %s is a change of the light", (_name, status, activeEffect) => {
    const data = { id: "light-a", type: "light", effects: { status }, effects_v2: { status: { effect: status } } };
    expect(parseBridgeEvents(message("update", data))).toEqual([{ kind: "light", id: "light-a", activeEffect }]);
  });

  test("news about an effect without its status is no change", () => {
    const data = { id: "light-a", type: "light", effects: {}, effects_v2: { status: { effect: "candle", parameters: { speed: 0.5 } } } };
    expect(parseBridgeEvents(message("update", data))).toEqual([]);
  });

  test("a grouped light update keeps power and brightness", () => {
    const data = { id: "group-a", type: "grouped_light", on: { on: true }, dimming: { brightness: 50 } };
    expect(parseBridgeEvents(message("update", data))).toEqual([{ kind: "grouped_light", id: "group-a", on: true, brightness: 50 }]);
  });

  test.each([
    ["inactive", false, false],
    ["static", true, false],
    ["dynamic_palette", true, true],
  ])("a scene status of %s reads as active: %p, dynamic: %p", (active, expected, dynamic) => {
    expect(parseBridgeEvents(message("update", { id: "scene-a", type: "scene", status: { active } }))).toEqual([
      { kind: "scene", id: "scene-a", active: expected, dynamic },
    ]);
  });

  test.each([
    ["connected", true],
    ["connectivity_issue", false],
    ["disconnected", false],
  ])("a zigbee status of %s reads as reachable: %p", (status, reachable) => {
    const data = { id: "zig-a", type: "zigbee_connectivity", owner: { rid: "device-1", rtype: "device" }, status };
    expect(parseBridgeEvents(message("update", data))).toEqual([{ kind: "zigbee", deviceId: "device-1", reachable }]);
  });

  test("events keep the order the bridge sent them in", () => {
    const text = JSON.stringify([
      { type: "update", data: [{ id: "light-a", type: "light", on: { on: true } }, { id: "scene-a", type: "scene", status: { active: "static" } }] },
      { type: "update", data: [{ id: "light-a", type: "light", on: { on: false } }] },
    ]);
    expect(parseBridgeEvents(text)).toEqual([
      { kind: "light", id: "light-a", on: true },
      { kind: "scene", id: "scene-a", active: true, dynamic: false },
      { kind: "light", id: "light-a", on: false },
    ]);
  });

  test.each([
    ["an added scene", message("add", { id: "scene-b", type: "scene" })],
    ["a deleted light", message("delete", { id: "light-a", type: "light" })],
    ["a renamed light", message("update", { id: "light-a", type: "light", metadata: { name: "Lamp" } })],
    ["an edited scene", message("update", { id: "scene-a", type: "scene", actions: [] })],
    ["a room with new members", message("update", { id: "room-a", type: "room", children: [] })],
    ["a zone with new members", message("update", { id: "zone-a", type: "zone", children: [] })],
    ["a deleted zone", message("delete", { id: "zone-a", type: "zone" })],
    ["a light it cannot read", message("update", { id: "light-a", type: "light", on: "yes" })],
    ["a payload that is not JSON", "[{"],
  ])("%s asks for a full reread", (_name, text) => {
    expect(parseBridgeEvents(text)).toEqual([{ kind: "structure" }]);
  });

  // Recorded from this bridge, which has a motion sensor.
  test("a sensor reading is ignored", () => {
    const data = { id: "c34d", id_v1: "/sensors/18", owner: { rid: "92e8", rtype: "device" }, temperature: { temperature: 23.45, temperature_valid: true }, type: "temperature" };
    expect(parseBridgeEvents(message("update", data))).toEqual([]);
  });
});

describe("bridge subscription", () => {
  test("waits 1, 2, 4, 8, 16, then 30 seconds while the bridge is away", async () => {
    const rig = createRig();
    const waits: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const failedAt = rig.clock.now();
      rig.latest().onClose("no answer");
      const before = rig.opens.length;
      while (rig.opens.length === before) await rig.clock.advance(500);
      waits.push(rig.clock.now() - failedAt);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  test("starts again from 1 second after a stream that lasted", async () => {
    const rig = createRig();
    rig.latest().onClose("no answer");
    await rig.clock.advance(1_000);
    rig.latest().onClose("no answer");
    await rig.clock.advance(2_000);
    rig.latest().onOpen();
    await rig.clock.advance(60_000);
    rig.latest().onClose("dropped");
    await rig.clock.advance(999);
    expect(rig.opens).toHaveLength(3);
    await rig.clock.advance(1);
    expect(rig.opens).toHaveLength(4);
  });

  test("reports each connection and passes events on", () => {
    const rig = createRig();
    rig.latest().onOpen();
    rig.latest().onText(`data: ${message("update", { id: "light-a", type: "light", on: { on: true } })}\n\n`);
    expect(rig.connected()).toBe(1);
    expect(rig.events).toEqual([{ kind: "light", id: "light-a", on: true }]);
  });

  test("a half-received event from a dropped stream does not leak into the next one", async () => {
    const rig = createRig();
    rig.latest().onOpen();
    rig.latest().onText("data: [{");
    rig.latest().onClose("dropped");
    await rig.clock.advance(1_000);
    rig.latest().onOpen();
    rig.latest().onText(`data: ${message("update", { id: "light-a", type: "light", on: { on: true } })}\n\n`);
    expect(rig.events).toEqual([{ kind: "light", id: "light-a", on: true }]);
  });

  test("stopping closes the stream and does not reconnect", async () => {
    const rig = createRig();
    rig.stop();
    rig.latest().onClose("closed");
    await rig.clock.advance(120_000);
    expect(rig.closed()).toBe(1);
    expect(rig.opens).toHaveLength(1);
  });
});

function createRig() {
  const clock = createClock();
  const opens: StreamHandlers[] = [];
  const events: BridgeEvent[] = [];
  let connectedCount = 0;
  let closedCount = 0;
  const stop = subscribeBridgeEvents(
    {
      open: (handlers) => {
        opens.push(handlers);
        return () => {
          closedCount += 1;
        };
      },
      now: clock.now,
      setTimer: clock.setTimer,
      log: () => undefined,
    },
    {
      onConnected: () => {
        connectedCount += 1;
      },
      onEvents: (batch) => events.push(...batch),
    },
  );
  return {
    clock,
    opens,
    events,
    stop,
    connected: () => connectedCount,
    closed: () => closedCount,
    latest: () => {
      const handlers = opens.at(-1);
      if (handlers === undefined) throw new Error("nothing opened the stream");
      return handlers;
    },
  };
}
