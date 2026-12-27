import type { ActiveAnimation } from "./effect-engine.ts";
import type { House } from "./house.ts";
import { diffHouse, groupsDisagree } from "./house-events.ts";
import type { BridgeEvent, BridgeEventHandlers } from "./hue-events.ts";
import type { LiveHueSession } from "./hue-session.ts";
import type { SpatialStatus } from "./spatial-engine.ts";
import type { PatternRecipe } from "./spatial-recipes.ts";

export type FeedSession = Pick<LiveHueSession, "snapshot" | "refreshLights" | "applyEvents">;

export type HouseFeedPorts = {
  /** Throws when no bridge is paired. */
  session: () => FeedSession;
  /** Opens the bridge event stream. Called once, by `follow` or by the first browser. */
  connect: (handlers: BridgeEventHandlers) => void;
  /** Gets the house after each read of the bridge, and after each single event that says whether a lamp answers. */
  seen: (house: House) => void;
  /** Takes the signals out of the house, so that no browser sees one. */
  steady: (house: House) => House;
  /** Turns the cached house into what the API serves. */
  present: (house: House) => House;
  setTimer: (run: () => void, ms: number) => () => void;
  log: (message: string) => void;
};

export type HouseFeed = {
  /** Listens to the bridge from now on, with or without a browser. Throws when no bridge is paired; the first browser after that tries again. */
  follow: () => void;
  /** One browser's Server-Sent Events: `house` for everything, then `patch` for changes, `animation` and `spatial` for what is running, and `pattern_preview` and `patterns` for recipes. */
  subscribe: () => ReadableStream<Uint8Array>;
  /** Tells every browser which effect is running. A browser still waiting for its house learns it from that. */
  sendAnimation: (activeAnimation: ActiveAnimation | null) => void;
  /** The same for the light pattern. */
  sendSpatial: (activeSpatial: SpatialStatus | null) => void;
  /** Shows every browser a recipe that nobody has started, and says how many browsers got it. */
  sendPreview: (recipe: PatternRecipe) => number;
  /** Tells every browser which recipes are saved. */
  sendPatterns: (patterns: PatternRecipe[]) => void;
  browsers: () => number;
};

type Browser = { controller: ReadableStreamDefaultController<Uint8Array>; hasHouse: boolean };

const SEND_MS = 100;
const REREAD_MS = 500;
const GROUP_CHECK_MS = 1_000;
const RETRY_READ_MS = 5_000;
const KEEPALIVE_MS = 25_000;
/** A browser this many messages behind is cut off. It reconnects and starts from a whole house. */
const MAX_BACKLOG = 64;

export function createHouseFeed(ports: HouseFeedPorts): HouseFeed {
  const encoder = new TextEncoder();
  const browsers = new Set<Browser>();
  const groupPower = new Map<string, boolean>();
  let lastSent: House | null = null;
  let connected = false;
  const sendSoon = once(send);
  const rereadSoon = once(() => void read(() => ports.session().snapshot({ fresh: true, join: false }), rereadSoon));
  const checkGroupsSoon = once(checkGroups);
  const keepAliveSoon = once(keepAlive);

  /** Runs `work` once after the shortest delay asked for, however often it is called in between. */
  function once(work: () => void): (ms: number) => void {
    let waiting = false;
    return (ms) => {
      if (waiting) return;
      waiting = true;
      ports.setTimer(() => {
        waiting = false;
        work();
      }, ms);
    };
  }

  function onEvents(events: BridgeEvent[]): void {
    // One at a time, because a lamp can drop and return within one message.
    for (const event of events) {
      const house = ports.session().applyEvents([event]);
      if (event.kind === "zigbee" && house !== null) ports.seen(house);
    }
    sendSoon(SEND_MS);
    if (events.some((event) => event.kind === "structure")) rereadSoon(REREAD_MS);
    for (const event of events) {
      if (event.kind === "grouped_light" && event.on !== undefined) groupPower.set(event.id, event.on);
    }
    if (groupPower.size > 0) checkGroupsSoon(GROUP_CHECK_MS);
  }

  function checkGroups(): void {
    const house = ports.session().applyEvents([]);
    const reread = house !== null && groupsDisagree(house, groupPower);
    groupPower.clear();
    if (reread) void read(() => ports.session().refreshLights(), rereadSoon);
  }

  async function read(work: () => Promise<House>, retry: (ms: number) => void): Promise<void> {
    try {
      ports.seen(await work());
      sendSoon(SEND_MS);
    } catch (error) {
      ports.log(`could not reread the bridge: ${error instanceof Error ? error.message : String(error)}`);
      retry(RETRY_READ_MS);
    }
  }

  function follow(): void {
    ports.session();
    if (connected) return;
    connected = true;
    ports.connect({ onConnected: () => rereadSoon(0), onEvents });
  }

  function current(): House | null {
    const house = ports.session().applyEvents([]);
    return house === null ? null : ports.steady(house);
  }

  function send(): void {
    const house = current();
    if (house === null) return;
    const diff = lastSent === null ? ({ kind: "structure" } as const) : diffHouse(lastSent, house);
    lastSent = house;
    let whole: string | null = null;
    for (const browser of browsers) {
      if (diff.kind === "structure" || !browser.hasHouse) {
        whole ??= message("house", ports.present(house));
        browser.hasHouse = true;
        write(browser, whole);
      } else if (diff.kind === "patch") {
        write(browser, message("patch", { revision: house.revision ?? 0, lights: diff.lights, scenes: diff.scenes }));
      }
    }
  }

  function keepAlive(): void {
    if (browsers.size === 0) return;
    for (const browser of browsers) write(browser, ": keepalive\n\n");
    keepAliveSoon(KEEPALIVE_MS);
  }

  function write(browser: Browser, text: string): void {
    if (!browsers.has(browser)) return;
    const bytes = encoder.encode(text);
    try {
      if ((browser.controller.desiredSize ?? 0) <= 0) {
        browsers.delete(browser);
        browser.controller.close();
        return;
      }
      browser.controller.enqueue(bytes);
    } catch {
      // Its tab closed in this moment. The other browsers still get their message.
      browsers.delete(browser);
    }
  }

  async function greet(browser: Browser): Promise<void> {
    try {
      await ports.session().snapshot();
    } catch {
      // The bridge is away. The reread after it reconnects sends this browser its house.
      return;
    }
    const house = current();
    if (house === null || browser.hasHouse) return;
    lastSent ??= house;
    browser.hasHouse = true;
    write(browser, message("house", ports.present(house)));
  }

  /** A browser without its house yet learns what is running from the house. It cannot draw a recipe before that either. */
  function broadcast(text: string): number {
    for (const browser of browsers) if (browser.hasHouse) write(browser, text);
    return [...browsers].filter((browser) => browser.hasHouse).length;
  }

  return {
    follow,
    subscribe: () => {
      follow();
      let browser: Browser | null = null;
      return new ReadableStream<Uint8Array>(
        {
          start: (controller) => {
            browser = { controller, hasHouse: false };
            browsers.add(browser);
            write(browser, ": connected\n\n");
            keepAliveSoon(KEEPALIVE_MS);
            void greet(browser);
          },
          cancel: () => {
            if (browser !== null) browsers.delete(browser);
          },
        },
        { highWaterMark: MAX_BACKLOG },
      );
    },
    sendAnimation: (activeAnimation) => void broadcast(message("animation", { activeAnimation })),
    sendSpatial: (activeSpatial) => void broadcast(message("spatial", { activeSpatial })),
    sendPreview: (recipe) => broadcast(message("pattern_preview", { recipe })),
    sendPatterns: (patterns) => void broadcast(message("patterns", { patterns })),
    browsers: () => browsers.size,
  };
}

function message(event: "house" | "patch" | "animation" | "spatial" | "pattern_preview" | "patterns", data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
