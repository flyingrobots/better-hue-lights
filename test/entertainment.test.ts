import { describe, expect, test } from "bun:test";
import { createEntertainment, encodeHueStream, type ChannelColor } from "../src/entertainment.ts";
import type { HueSession } from "../src/hue-session.ts";
import { createClock } from "./support/clock.ts";

const DINING = "b7e42c90-1d5f-4e83-8c26-94a0f1d37e02";
const MUSIC = "5d0c1f3a-6b2e-4c47-9a18-3e7f20b4d601";

describe("HueStream v2 packet", () => {
  // Oracle: the message layout in Philips' "Hue Entertainment API" guide, written out by hand.
  test("matches the documented layout byte for byte", () => {
    const packet = encodeHueStream(DINING, 7, [
      { channelId: 0, r: 0xffff, g: 0, b: 0x1234 },
      { channelId: 4, r: 1, g: 0x8000, b: 0xfffe },
    ]);
    const header = "48756553747265616d" + "0200" + "07" + "0000" + "00" + "00";
    const area = "62376534326339302d316435662d346538332d386332362d393461306631643337653032";
    const channels = "00ffff00001234" + "0400018000fffe";
    expect(packet.toString("hex")).toBe(header + area + channels);
  });

  test("is 52 bytes plus 7 for each channel", () => {
    const channels = (count: number): ChannelColor[] => Array.from({ length: count }, (_, channelId) => ({ channelId, r: 0, g: 0, b: 0 }));
    expect([0, 1, 5, 20].map((count) => encodeHueStream(DINING, 0, channels(count)).length)).toEqual([52, 59, 87, 192]);
  });

  test("the sequence byte wraps after 255", () => {
    expect([0, 255, 256, 700].map((sequence) => encodeHueStream(DINING, sequence, [])[11])).toEqual([0, 255, 0, 188]);
  });

  test("holds a color to what 16 bits can carry", () => {
    const packet = encodeHueStream(DINING, 0, [{ channelId: 1, r: 70_000, g: -5, b: 100.6 }]);
    expect(packet.subarray(53).toString("hex")).toBe("ffff" + "0000" + "0065");
  });

  test("refuses what the bridge could not read", () => {
    const black = { r: 0, g: 0, b: 0 };
    expect(() => encodeHueStream("music", 0, [])).toThrow("area id");
    expect(() => encodeHueStream(DINING, 0, [{ channelId: 256, ...black }])).toThrow("channel");
    expect(() => encodeHueStream(DINING, 0, Array.from({ length: 21 }, (_, channelId) => ({ channelId, ...black })))).toThrow("20 channels");
  });
});

type Setup = { status?: string; failLink?: boolean; failStop?: boolean; refuseStart?: boolean };

function area(id: string, name: string, channels: number[], status: string) {
  return {
    id,
    metadata: { name },
    configuration_type: "music",
    status,
    channels: channels.map((channel_id) => ({ channel_id, position: { x: 0, y: 0, z: 0 } })),
    light_services: [{ rid: `light-of-${name}`, rtype: "light" }],
  };
}

/** A bridge and a DTLS link in memory. `log` keeps every step in the order it happened. */
function setup({ status = "inactive", failLink = false, failStop = false, refuseStart = false }: Setup = {}) {
  const clock = createClock();
  const log: string[] = [];
  const packets: Array<{ at: number; packet: Buffer }> = [];
  const targets: Array<{ host: string; identity: string; psk: string }> = [];
  const streaming = new Set(status === "active" ? [MUSIC] : []);
  const statusOf = (id: string) => (streaming.has(id) ? "active" : "inactive");
  let drop = (_reason: string): void => undefined;
  const session: Pick<HueSession, "credentials" | "request"> = {
    credentials: { bridgeHost: "bridge.example", bridgeId: "001788FFFE123456", applicationKey: "app-key", clientKey: "00112233445566778899AABBCCDDEEFF" },
    request: async (call) => {
      if (call.method === "GET") return JSON.stringify({ errors: [], data: [area(DINING, "Dining", [0, 3], statusOf(DINING)), area(MUSIC, "Music", [0], statusOf(MUSIC))] });
      const { action } = JSON.parse(call.body ?? "") as { action: string };
      const id = call.path.endsWith(DINING) ? DINING : MUSIC;
      log.push(`${action} ${id === DINING ? "Dining" : "Music"}`);
      if (action === "stop" && failStop) throw new Error("bridge returned HTTP 503");
      if (action === "start" && refuseStart) return JSON.stringify({ errors: [{ description: "no free stream" }], data: [] });
      if (action === "start") streaming.add(id);
      else streaming.delete(id);
      return JSON.stringify({ errors: [], data: [] });
    },
  };
  const entertainment = createEntertainment({
    openLink: async ({ host, identity, psk }, onClosed) => {
      targets.push({ host, identity, psk: psk.toString("hex") });
      if (failLink) throw new Error("The DTLS handshake timed out");
      log.push("link open");
      drop = onClosed;
      return {
        send: (packet) => packets.push({ at: clock.now(), packet }),
        close: async () => void log.push("link closed"),
      };
    },
    freeLamps: async ({ lightIds }) => void log.push(`free ${lightIds.join()}`),
    now: clock.now,
    setTimer: clock.setTimer,
    log: (line) => log.push(line),
  });
  const colorsAt = (index: number) => packets.at(index)?.packet.subarray(52).toString("hex");
  return { clock, log, packets, targets, session, entertainment, colorsAt, drop: (reason: string) => drop(reason) };
}

describe("entertainment stream", () => {
  test("starts the area, then opens the link with the stored keys", async () => {
    const { entertainment, session, log, targets } = setup();
    const stream = await entertainment.start(session, "dining");
    expect(stream).toMatchObject({ areaId: DINING, area: "Dining" });
    expect(log).toEqual(["free light-of-Dining", "start Dining", "link open"]);
    expect(targets).toEqual([{ host: "bridge.example", identity: "app-key", psk: "00112233445566778899aabbccddeeff" }]);
  });

  test("sends 50 frames a second, each with the next sequence byte", async () => {
    const { entertainment, session, clock, packets } = setup();
    await entertainment.start(session, DINING);
    await clock.advance(1_000);
    expect(packets.map(({ at }) => at)).toEqual(Array.from({ length: 51 }, (_, frame) => frame * 20));
    expect(packets.map(({ packet }) => packet[11])).toEqual(Array.from({ length: 51 }, (_, frame) => frame));
    expect(entertainment.status()).toMatchObject({ framesSent: 51, runningMs: 1_000 });
  });

  test("every frame carries every channel, black until it is given a color", async () => {
    const { entertainment, session, clock, colorsAt } = setup();
    await entertainment.start(session, DINING, [{ channelId: 3, r: 0xffff, g: 0, b: 0 }]);
    expect(colorsAt(0)).toBe("00000000000000" + "03ffff00000000");
    entertainment.setFrame([{ channelId: 0, r: 0, g: 0, b: 0xffff }]);
    await clock.advance(20);
    expect(colorsAt(1)).toBe("0000000000ffff" + "03ffff00000000");
    await clock.advance(20);
    expect(colorsAt(2)).toBe(colorsAt(1)!);
  });

  test("a frame for a channel the area lacks is refused", async () => {
    const { entertainment, session, log } = setup();
    const stray = [{ channelId: 9, r: 0, g: 0, b: 0 }];
    await expect(entertainment.start(session, DINING, stray)).rejects.toThrow("no channel 9");
    expect(log).toEqual([]);
    expect(() => entertainment.setFrame(stray)).toThrow("nothing is streaming");
    await entertainment.start(session, DINING);
    expect(() => entertainment.setFrame(stray)).toThrow("no channel 9");
  });

  test("stopping closes the link, releases the area, and ends the frames", async () => {
    const { entertainment, session, clock, log, packets } = setup();
    await entertainment.start(session, DINING);
    await clock.advance(40);
    expect(await entertainment.stop()).toEqual({ status: "stopped" });
    expect(log.slice(-2)).toEqual(["link closed", "stop Dining"]);
    const sent = packets.length;
    await clock.advance(500);
    expect(packets.length).toBe(sent);
    expect(entertainment.status()).toBeNull();
    expect(await entertainment.stop()).toEqual({ status: "idle" });
  });

  test("a failed handshake releases the area", async () => {
    const { entertainment, session, log } = setup({ failLink: true });
    await expect(entertainment.start(session, DINING)).rejects.toThrow("handshake timed out");
    expect(log).toEqual(["free light-of-Dining", "start Dining", "stop Dining"]);
    expect(entertainment.status()).toBeNull();
  });

  test("a start the bridge refuses opens no link", async () => {
    const { entertainment, session, targets } = setup({ refuseStart: true });
    await expect(entertainment.start(session, DINING)).rejects.toThrow("no free stream");
    expect(targets).toEqual([]);
    expect(entertainment.status()).toBeNull();
  });

  test("a client key that is not hex is refused before the area is touched", async () => {
    const { entertainment, session, log } = setup();
    const broken = { ...session, credentials: { ...session.credentials, clientKey: "not-a-key" } };
    await expect(entertainment.start(broken, DINING)).rejects.toThrow("not hex");
    expect(log).toEqual([]);
  });

  test("a second area replaces the first, because the bridge carries one stream", async () => {
    const { entertainment, session, log } = setup();
    await Promise.all([entertainment.start(session, DINING), entertainment.start(session, MUSIC)]);
    expect(log).toEqual(["free light-of-Dining", "start Dining", "link open", "link closed", "stop Dining", "free light-of-Music", "start Music", "link open"]);
    expect(entertainment.status()?.areaId).toBe(MUSIC);
  });

  test("starting the same area again begins a new stream", async () => {
    const { entertainment, session, log, clock } = setup();
    await entertainment.start(session, DINING);
    await clock.advance(100);
    expect(await entertainment.start(session, DINING)).toMatchObject({ areaId: DINING, framesSent: 1, runningMs: 0 });
    expect(log.slice(3)).toEqual(["link closed", "stop Dining", "free light-of-Dining", "start Dining", "link open"]);
  });

  test("an area another app is streaming to is left alone", async () => {
    const { entertainment, session, log } = setup({ status: "active" });
    await expect(entertainment.start(session, DINING)).rejects.toThrow("another app is streaming to Music");
    expect(log).toEqual([]);
  });

  // Another app may own the area by then, and a stop would end its stream.
  test("a link the bridge ends is forgotten without stopping the area", async () => {
    const { entertainment, session, clock, log, packets, drop } = setup();
    await entertainment.start(session, DINING);
    drop("the bridge ended the stream");
    await clock.advance(200);
    expect(packets.length).toBe(1);
    expect(entertainment.status()).toBeNull();
    expect(log.slice(3)).toEqual(["entertainment stream to Dining ended: the bridge ended the stream"]);
  });

  test("a stop the bridge refuses is reported, and the frames still end", async () => {
    const { entertainment, session, clock, packets } = setup({ failStop: true });
    await entertainment.start(session, DINING);
    await expect(entertainment.stop()).rejects.toThrow("HTTP 503");
    await clock.advance(200);
    expect(packets.length).toBe(1);
    expect(entertainment.status()).toBeNull();
  });

  test("live colors are asked for at each frame, on top of the first ones", async () => {
    const { entertainment, session, clock, colorsAt } = setup();
    const paint = () => [{ channelId: 0, r: clock.now(), g: 0, b: 0 }];
    await entertainment.start(session, DINING, [{ channelId: 3, r: 0, g: 0, b: 0xffff }], { paint, onEnded: () => undefined });
    await clock.advance(40);
    expect([0, 1, 2].map(colorsAt)).toEqual(["0000", "0014", "0028"].map((red) => `00${red}00000000` + "0300000000ffff"));
  });

  test("live colors for a channel the area lacks are refused before the lamps are taken", async () => {
    const { entertainment, session, log } = setup();
    const live = { paint: () => [{ channelId: 9, r: 0, g: 0, b: 0 }], onEnded: () => undefined };
    await expect(entertainment.start(session, DINING, [], live)).rejects.toThrow("no channel 9");
    expect(log).toEqual([]);
  });

  test.each<[string, (rig: ReturnType<typeof setup>) => unknown]>([
    ["it is stopped", ({ entertainment }) => entertainment.stop()],
    ["another area starts", ({ entertainment, session }) => entertainment.start(session, MUSIC)],
    ["the bridge ends it", ({ drop }) => drop("gone")],
  ])("live colors hear once that the stream ended when %s", async (_name, finish) => {
    const rig = setup();
    let ended = 0;
    await rig.entertainment.start(rig.session, DINING, [], { paint: () => [], onEnded: () => (ended += 1) });
    await finish(rig);
    await rig.entertainment.stop();
    expect(ended).toBe(1);
  });

  test("a late timer skips the frames it missed and returns to the 20 ms grid", async () => {
    let now = 0;
    let due: { run: () => void; ms: number } | null = null;
    const sent: number[] = [];
    const { session } = setup();
    const entertainment = createEntertainment({
      openLink: async () => ({ send: () => sent.push(now), close: async () => undefined }),
      freeLamps: async () => undefined,
      now: () => now,
      setTimer: (run, ms) => {
        due = { run, ms };
        return () => undefined;
      },
      log: () => undefined,
    });
    await entertainment.start(session, DINING);
    for (const late of [0, 45, 0, 3, 0]) {
      const { run, ms } = due!;
      now += ms + late;
      run();
    }
    expect(sent).toEqual([0, 20, 85, 100, 123, 140]);
  });
});
