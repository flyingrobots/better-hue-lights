import { describe, expect, test } from "bun:test";
import type { House } from "../src/house.ts";
import type { HueSession } from "../src/hue-session.ts";
import { parseAllowedHosts } from "../src/request-guard.ts";
import { createSpaceUndo } from "../src/space-undo.ts";
import { handleApi } from "../src/web-api.ts";
import { idleLamps } from "./support/idle-lamps.ts";

const lamp = { id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable" as const, gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true };
const house: House = {
  homeGroupedLightId: null,
  rooms: [{ id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] }],
  lights: [lamp],
  scenes: [],
};

/** Sends "turn off the kitchen" to `base`, or `init` when given, and reports the status and what reached the bridge. */
async function send(base: string, origin: string | null, options: { path?: string; init?: RequestInit; allowedHosts?: readonly string[] } = {}) {
  const writes: string[] = [];
  const session: HueSession = {
    credentials: { bridgeHost: "", bridgeId: "", applicationKey: "", clientKey: "" },
    request: async (call) => {
      writes.push(call.path);
      return "{}";
    },
    snapshot: async () => house,
    refreshLights: async () => house,
  };
  // Browsers send this content type without asking the server first.
  const headers: Record<string, string> = { "content-type": "text/plain", ...(origin === null ? {} : { origin }) };
  const init = options.init ?? { method: "POST", body: JSON.stringify({ text: "turn off the kitchen" }) };
  const { allowedHosts } = options;
  const response = await handleApi(new Request(`${base}${options.path ?? "/api/command"}`, { ...init, headers }), {
    session: () => session,
    lamps: idleLamps(),
    spaceUndo: createSpaceUndo(),
    ...(allowedHosts === undefined ? {} : { allowedHosts }),
  });
  const body = (await response!.json()) as { error?: string };
  return { status: response!.status, writes, error: body.error };
}

describe("requests from another website", () => {
  // Oracle: RFC 6454. An origin is a scheme, a host and a port. `null` is what a sandboxed page sends.
  test.each([
    ["another site", "http://127.0.0.1:4527", "https://evil.example"],
    ["another port on this machine", "http://127.0.0.1:4527", "http://127.0.0.1:3000"],
    ["another name for this machine", "http://127.0.0.1:4527", "http://localhost:4527"],
    ["a site that starts with the server's name", "http://hue.example.ts.net", "https://hue.example.ts.net.evil.example"],
    ["a sandboxed page", "http://127.0.0.1:4527", "null"],
    ["an origin that is not one", "http://127.0.0.1:4527", "evil"],
  ])("%s cannot change a light", async (_, base, origin) => {
    const { status, writes, error } = await send(base, origin);
    expect({ status, writes }).toEqual({ status: 403, writes: [] });
    expect(error).toContain("another website");
  });

  test.each([
    ["the page on this machine", "http://127.0.0.1:4527", "http://127.0.0.1:4527"],
    // Tailscale Serve ends the HTTPS connection, so the server sees plain HTTP.
    ["the page behind an HTTPS proxy", "http://hue.example.ts.net", "https://hue.example.ts.net"],
    ["a script, which sends no origin", "http://127.0.0.1:4527", null],
  ])("%s can change a light", async (_, base, origin) => {
    expect(await send(base, origin)).toMatchObject({ status: 200, writes: ["/clip/v2/resource/grouped_light/group-k"] });
  });
});

// A site can point its own name at this machine. Its page then has the same origin as the server, so only the name gives it away.
describe("the name the server is reached by", () => {
  test.each(["evil.example:4527", "ts.net.evil.example", "evilts.net", "127.0.0.1.evil.example", "local.evil.example"])("%s is refused, for reading as well", async (host) => {
    const write = await send(`http://${host}`, `http://${host}`);
    expect({ status: write.status, writes: write.writes }).toEqual({ status: 403, writes: [] });
    expect(write.error).toContain("BETTER_HUE_LIGHTS_ALLOWED_HOSTS");
    expect((await send(`http://${host}`, null, { path: "/api/house", init: {} })).status).toBe(403);
  });

  test.each(["localhost:4527", "192.168.1.20:4527", "[::1]:4527", "mac-mini:4527", "mac-mini.local:4527", "hue.example.ts.net"])("%s is accepted", async (host) => {
    expect((await send(`http://${host}`, `http://${host}`)).status).toBe(200);
  });

  test("a name that the settings list is accepted, and only that name", async () => {
    const allowedHosts = ["lights.example.org"];
    expect((await send("http://lights.example.org", "https://lights.example.org", { allowedHosts })).status).toBe(200);
    expect((await send("http://www.lights.example.org", "https://www.lights.example.org", { allowedHosts })).status).toBe(403);
  });

  test("the setting is a list with commas, in any case", () => {
    expect(parseAllowedHosts(" Lights.example.org, ,home.example.org ")).toEqual(["lights.example.org", "home.example.org"]);
    expect(parseAllowedHosts(undefined)).toEqual([]);
  });
});
