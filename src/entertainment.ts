import { clipWarnings } from "./clip-result.ts";
import { resolveEntertainmentArea, type EntertainmentArea } from "./house.ts";
import { fetchEntertainmentAreas, type HueSession } from "./hue-session.ts";

const FRAME_MS = 20;
const HEADER_BYTES = 16;
const AREA_ID_BYTES = 36;
const CHANNEL_BYTES = 7;
export const MAX_CHANNELS = 20;
export const MAX_LEVEL = 0xffff;

/** Red, green, and blue are 16-bit levels, from 0 to 65535. */
export type ChannelColor = { channelId: number; r: number; g: number; b: number };

export type EntertainmentLink = {
  send: (packet: Buffer) => void;
  close: () => Promise<void>;
};

export type LinkTarget = { host: string; identity: string; psk: Buffer };

/** Calls `onClosed` when the link ends by itself, not after `close`. */
export type OpenLink = (target: LinkTarget, onClosed: (reason: string) => void) => Promise<EntertainmentLink>;

export type EntertainmentPorts = {
  openLink: OpenLink;
  /** Ends whatever else is writing to these lamps. */
  freeLamps: (lamps: Pick<EntertainmentArea, "lightIds">) => Promise<void>;
  now: () => number;
  setTimer: (run: () => void, ms: number) => () => void;
  log: (line: string) => void;
};

export type EntertainmentStatus = { areaId: string; area: string; lightIds: string[]; framesSent: number; runningMs: number };

/** Colors that move by themselves. */
export type LiveFrames = {
  /** Called for each frame. A channel it leaves out keeps its color. */
  paint: () => readonly ChannelColor[];
  /** Called once when the stream ends, whoever ended it. */
  onEnded: () => void;
};

type StreamSession = Pick<HueSession, "credentials" | "request">;

export type Entertainment = {
  /** Takes over the area's lamps. A channel without a color is black. */
  start: (session: StreamSession, query: string, colors?: readonly ChannelColor[], live?: LiveFrames) => Promise<EntertainmentStatus>;
  /** Changes these channels from the next frame on. The others keep their color. */
  setFrame: (colors: readonly ChannelColor[]) => void;
  stop: () => Promise<{ status: "stopped" | "idle" }>;
  status: () => EntertainmentStatus | null;
};

type Stream = {
  session: StreamSession;
  area: EntertainmentArea;
  link: EntertainmentLink;
  colors: Map<number, ChannelColor>;
  live: LiveFrames | undefined;
  startedAt: number;
  framesSent: number;
  cancelTimer: () => void;
};

/** One HueStream v2 message in RGB. All numbers are big-endian. */
export function encodeHueStream(areaId: string, sequence: number, colors: readonly ChannelColor[]): Buffer {
  if (Buffer.byteLength(areaId) !== AREA_ID_BYTES) throw new Error(`an entertainment area id has ${AREA_ID_BYTES} characters`);
  if (colors.length > MAX_CHANNELS) throw new Error(`one frame holds at most ${MAX_CHANNELS} channels`);
  const packet = Buffer.alloc(HEADER_BYTES + AREA_ID_BYTES + colors.length * CHANNEL_BYTES);
  packet.write("HueStream", 0, "latin1");
  packet[9] = 2; // Version 2.0. Byte 10 is the minor version.
  packet[11] = sequence & 0xff;
  // Bytes 12, 13, and 15 are reserved. Byte 14 is the color space, and 0 means RGB.
  packet.write(areaId, HEADER_BYTES, "latin1");
  colors.forEach(({ channelId, r, g, b }, index) => {
    if (!Number.isInteger(channelId) || channelId < 0 || channelId > 0xff) throw new Error(`channel ${channelId} does not fit in one byte`);
    const at = HEADER_BYTES + AREA_ID_BYTES + index * CHANNEL_BYTES;
    packet[at] = channelId;
    [r, g, b].forEach((level, part) => packet.writeUInt16BE(Math.round(Math.min(MAX_LEVEL, Math.max(0, level))), at + 1 + part * 2));
  });
  return packet;
}

/** Runs one stream at a time, because that is all the bridge carries. */
export function createEntertainment(ports: EntertainmentPorts): Entertainment {
  let active: Stream | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  /** Starts and stops wait for each other, so two pages cannot leave the bridge half switched. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  }

  async function begin(session: StreamSession, query: string, colors: readonly ChannelColor[], live: LiveFrames | undefined): Promise<EntertainmentStatus> {
    const areas = await fetchEntertainmentAreas(session);
    const area = resolveEntertainmentArea(query, areas);
    const taken = areas.find((candidate) => candidate.active && candidate.id !== active?.area.id);
    if (taken !== undefined) throw new Error(`another app is streaming to ${taken.name}`);
    const frame = new Map(area.channels.map(({ id }) => [id, { channelId: id, r: 0, g: 0, b: 0 }]));
    paint(area, frame, colors);
    // A channel the area lacks shows up here, before the lamps are taken.
    if (live !== undefined) paint(area, frame, live.paint());
    const target = linkTarget(session);

    await end();
    await ports.freeLamps(area);
    await setStreaming(session, area, "start");
    let stream: Stream | null = null;
    let link: EntertainmentLink;
    try {
      link = await ports.openLink(target, (reason) => forget(stream, reason));
    } catch (error) {
      await setStreaming(session, area, "stop").catch((failure: unknown) => ports.log(`could not release ${area.name}: ${String(failure)}`));
      throw error;
    }
    stream = { session, area, link, colors: frame, live, startedAt: ports.now(), framesSent: 0, cancelTimer: () => undefined };
    active = stream;
    run(stream);
    return statusOf(stream);
  }

  /** Sends on a fixed 20 ms grid. A late timer skips the frames it missed, so the bridge never gets a burst. */
  function run(stream: Stream): void {
    let tick = 0;
    const next = (): void => {
      if (stream.live !== undefined) paint(stream.area, stream.colors, stream.live.paint());
      stream.link.send(encodeHueStream(stream.area.id, stream.framesSent, [...stream.colors.values()]));
      stream.framesSent += 1;
      const now = ports.now();
      tick = Math.max(tick + 1, Math.ceil((now - stream.startedAt) / FRAME_MS));
      stream.cancelTimer = ports.setTimer(next, stream.startedAt + tick * FRAME_MS - now);
    };
    next();
  }

  function forget(stream: Stream | null, reason: string): void {
    if (stream === null || active !== stream) return;
    stream.cancelTimer();
    active = null;
    ports.log(`entertainment stream to ${stream.area.name} ended: ${reason}`);
    stream.live?.onEnded();
  }

  async function end(): Promise<"stopped" | "idle"> {
    const stream = active;
    if (stream === null) return "idle";
    stream.cancelTimer();
    active = null;
    stream.live?.onEnded();
    await stream.link.close();
    await setStreaming(stream.session, stream.area, "stop");
    return "stopped";
  }

  function statusOf(stream: Stream): EntertainmentStatus {
    return { areaId: stream.area.id, area: stream.area.name, lightIds: stream.area.lightIds, framesSent: stream.framesSent, runningMs: Math.round(ports.now() - stream.startedAt) };
  }

  return {
    start: (session, query, colors = [], live) => inTurn(() => begin(session, query, colors, live)),
    setFrame: (colors) => {
      if (active === null) throw new Error("nothing is streaming");
      paint(active.area, active.colors, colors);
    },
    stop: () => inTurn(async () => ({ status: await end() })),
    status: () => (active === null ? null : statusOf(active)),
  };
}

function paint(area: EntertainmentArea, frame: Map<number, ChannelColor>, colors: readonly ChannelColor[]): void {
  const stray = colors.find(({ channelId }) => !frame.has(channelId));
  if (stray !== undefined) throw new Error(`${area.name} has no channel ${stray.channelId}`);
  for (const color of colors) frame.set(color.channelId, { ...color });
}

function linkTarget({ credentials }: StreamSession): LinkTarget {
  // Buffer.from drops what is not hex without a word, and the handshake would then only time out.
  if (!/^([0-9a-f]{2})+$/i.test(credentials.clientKey)) throw new Error("the stored client key is not hex; pair with the bridge again");
  return { host: credentials.bridgeHost, identity: credentials.applicationKey, psk: Buffer.from(credentials.clientKey, "hex") };
}

async function setStreaming(session: StreamSession, area: EntertainmentArea, action: "start" | "stop"): Promise<void> {
  const answer = await session.request({ method: "PUT", path: `/clip/v2/resource/entertainment_configuration/${area.id}`, body: JSON.stringify({ action }) });
  const [refusal] = clipWarnings(answer);
  if (refusal !== undefined) throw new Error(refusal);
}
