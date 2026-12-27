import { createServer } from "node:http";
import { join } from "node:path";
import { serveApp } from "./app-files.ts";
import { createHealthDiary, fileDiaryStore } from "./health-diary.ts";
import { createHouseFeed } from "./house-feed.ts";
import { subscribeBridgeEvents } from "./hue-events.ts";
import { openHueStream } from "./hue-http.ts";
import { openSession, type LiveHueSession } from "./hue-session.ts";
import { openLamps } from "./lamp-host.ts";
import { messageOf } from "./lamp-restore.ts";
import { writeResponse } from "./node-response.ts";
import { createPatternLibrary, filePatternStore } from "./pattern-library.ts";
import { publicHouse } from "./public-house.ts";
import { parseAllowedHosts } from "./request-guard.ts";
import { lampStops, shutDownOn } from "./shutdown.ts";
import { createSpaceUndo } from "./space-undo.ts";
import { handleApi } from "./web-api.ts";

const host = process.env.BETTER_HUE_LIGHTS_HOST ?? "127.0.0.1";
const port = Number(process.env.BETTER_HUE_LIGHTS_PORT ?? "4527");
const allowedHosts = parseAllowedHosts(process.env.BETTER_HUE_LIGHTS_ALLOWED_HOSTS);
const dist = join(import.meta.dirname, "..", "web", "dist");

let session: LiveHueSession | null = null;
const lamps = openLamps();
const spaceUndo = createSpaceUndo();
const patterns = createPatternLibrary(filePatternStore());
const diary = createHealthDiary({ store: fileDiaryStore(), now: Date.now, log: console.error });

function currentSession(): LiveHueSession {
  if (session === null) session = openSession();
  return session;
}

function setTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

const feed = createHouseFeed({
  session: currentSession,
  connect: (handlers) => {
    const { bridgeHost, bridgeId, applicationKey } = currentSession().credentials;
    subscribeBridgeEvents(
      {
        open: (stream) => openHueStream({ host: bridgeHost, bridgeId, applicationKey }, stream),
        now: () => performance.now(),
        setTimer,
        log: console.error,
      },
      handlers,
    );
  },
  seen: (house) => void diary.observe(house.lights),
  steady: lamps.steady,
  present: (house) => publicHouse(house, lamps),
  setTimer,
  log: console.error,
});

lamps.effects.onChange(() => feed.sendAnimation(lamps.effects.status()));
lamps.spatial.onChange(() => feed.sendSpatial(lamps.spatial.status()));
patterns.onChange(feed.sendPatterns);

// Not SIGHUP, because handling it would end a server that was started with nohup.
shutDownOn(["SIGTERM", "SIGINT"], lampStops(lamps));

const server = createServer(async (req, res) => {
  try {
    const request = await toRequest(req);
    const api = await handleApi(request, { session: currentSession, lamps, spaceUndo, patterns, preview: feed.sendPreview, events: feed.subscribe, health: diary.report, allowedHosts });
    const response = api ?? (await serveApp(request, dist));
    await writeResponse(res, response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    res.statusCode = 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: message }));
  }
});

server.listen(port, host, () => {
  console.log(`better-hue-lights web listening on http://${host}:${port}`);
  try {
    // Lamps also drop while nobody looks at the page.
    feed.follow();
  } catch (error) {
    console.error(`not following the bridge until a page opens: ${messageOf(error)}`);
  }
});

async function toRequest(req: import("node:http").IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(", "));
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const method = req.method ?? "GET";
  const url = `http://${req.headers.host ?? "127.0.0.1"}${req.url ?? "/"}`;
  if (method === "GET" || method === "HEAD" || chunks.length === 0) {
    return new Request(url, { method, headers });
  }
  return new Request(url, { method, headers, body: Buffer.concat(chunks) });
}
