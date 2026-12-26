import { createServer } from "node:http";
import { join } from "node:path";
import { serveApp } from "./app-files.ts";
import { activeAnimation, endAnimation, onAnimationChange } from "./control.ts";
import { createHouseFeed } from "./house-feed.ts";
import { subscribeBridgeEvents } from "./hue-events.ts";
import { openHueStream } from "./hue-http.ts";
import { openSession, type LiveHueSession } from "./hue-session.ts";
import { writeResponse } from "./node-response.ts";
import { parseAllowedHosts } from "./request-guard.ts";
import { lampStops, shutDown } from "./shutdown.ts";
import { bridgeEntertainment, bridgeSpatial } from "./spatial-host.ts";
import { handleApi, publicHouse } from "./web-api.ts";

const host = process.env.BETTER_HUE_LIGHTS_HOST ?? "127.0.0.1";
const port = Number(process.env.BETTER_HUE_LIGHTS_PORT ?? "4527");
const allowedHosts = parseAllowedHosts(process.env.BETTER_HUE_LIGHTS_ALLOWED_HOSTS);
const dist = join(import.meta.dirname, "..", "web", "dist");

let session: LiveHueSession | null = null;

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
  present: (house) => publicHouse(house, bridgeSpatial.status()),
  setTimer,
  log: console.error,
});

onAnimationChange(() => feed.sendAnimation(activeAnimation()));
bridgeSpatial.onChange(() => feed.sendSpatial(bridgeSpatial.status()));

// Without this, a restart would leave the last colors of a pattern or an effect on the lamps. With `once`, a second
// signal of the same kind ends the process at once.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => void shutDown(lampStops(bridgeSpatial, bridgeEntertainment, endAnimation), { setTimer, exit: process.exit, log: console.error }));
}

const server = createServer(async (req, res) => {
  try {
    const request = await toRequest(req);
    const api = await handleApi(request, { session: currentSession, events: feed.subscribe, allowedHosts });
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
