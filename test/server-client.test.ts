import { describe, expect, test } from "bun:test";
import { findServer, serverControl, serverUrl, type ClientPorts } from "../src/server-client.ts";
import { createControlRig } from "./support/controls.ts";

const URL_ = "http://127.0.0.1:4527";
const never = () => new AbortController().signal;
const answering = (body: string, status = 200): ClientPorts => ({ fetch: async () => new Response(body, { status }), timeout: never });

describe("looking for the web server", () => {
  test("finds it by its health check", async () => {
    const { fetch, asked } = createControlRig("server");
    expect(await findServer(URL_, { fetch, timeout: never })).not.toBeNull();
    expect(asked).toEqual(["GET /api/health"]);
  });

  test("finds none where nothing listens", async () => {
    // A port that was free a moment ago refuses the connection.
    const gone = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
    const url = String(gone.url);
    await gone.stop(true);
    expect(await findServer(url, { fetch, timeout: never })).toBeNull();
  });

  // Oracle: the specified half second.
  test("gives up on one that does not answer within half a second", async () => {
    const giveUp = new AbortController();
    const asked: number[] = [];
    const looking = findServer(URL_, {
      fetch: (_url, { signal }) => new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")))),
      timeout: (ms) => {
        asked.push(ms);
        return giveUp.signal;
      },
    });
    giveUp.abort();
    expect([await looking, asked]).toEqual([null, [500]]);
  });

  test.each([
    ["another app", '{"app":"something-else"}', 200],
    ["a page", "<!doctype html>", 200],
    ["an older version without the check", '{"error":"no such route"}', 404],
    ["a proxy whose server is down", "Bad Gateway", 502],
  ])("takes %s for no server", async (_name, body, status) => {
    expect(await findServer(URL_, answering(body, status))).toBeNull();
  });

  // Going to the bridge instead would hide a wrong setting, and leave two owners of the lamps.
  test("says so when the server refuses this address", async () => {
    await expect(findServer(URL_, answering('{"error":"hue.example is not a name this server answers to."}', 403))).rejects.toThrow("hue.example is not a name");
  });

  test("says so when the address is not one", async () => {
    await expect(findServer("hue.example", answering("{}"))).rejects.toThrow("BETTER_HUE_LIGHTS_URL is not a web address: hue.example");
  });
});

// Oracle: the port that the server uses when nothing is set.
test.each([
  [undefined, URL_],
  ["", URL_],
  ["  ", URL_],
  [" https://hue.example.ts.net ", "https://hue.example.ts.net"],
])("the setting %p means %s", (setting, url) => {
  expect(serverUrl(setting)).toBe(url);
});

describe("a request to the web server", () => {
  test("waits a minute, because signals wait for each other", async () => {
    const waited: number[] = [];
    const timeout = (ms: number) => (waited.push(ms), AbortSignal.abort());
    const fetch: ClientPorts["fetch"] = (_url, { signal }) => (signal?.aborted === true ? Promise.reject(new DOMException("timed out", "TimeoutError")) : new Promise(() => undefined));
    const answer = serverControl(URL_, { fetch, timeout }).signal({ target: "desk" });
    expect(await Promise.race([answer.catch(String), new Promise((resolve) => setImmediate(resolve, "still waiting"))])).toContain("timed out");
    expect(waited).toEqual([60_000]);
  });

  test("plays the scene of the room that was named, when others have one with the same name", async () => {
    const asked: string[] = [];
    const rooms = ["bedroom", "kitchen"].map((id) => ({ id, name: id, kind: "room" }));
    const scenes = rooms.map(({ id }) => ({ id: `relax-${id}`, name: "Relax", roomId: id }));
    const fetch: ClientPorts["fetch"] = async (url) => (asked.push(new URL(url).pathname), Response.json({ rooms, scenes, warnings: [] }));
    await serverControl(URL_, { fetch, timeout: never }).recallScene("relax", "kitchen");
    expect(asked).toEqual(["/api/house", "/api/scenes/relax-kitchen/recall"]);
  });

  test("goes to the server's own path, also when it is served below one", async () => {
    const urls: string[] = [];
    const ports: ClientPorts = { fetch: async (url) => (urls.push(url), new Response('{"status":"idle","warnings":[]}')), timeout: never };
    await serverControl("https://hue.example.ts.net", ports).stopEffect();
    await serverControl("https://hue.example.ts.net/lights/", ports).stopEffect();
    expect(urls).toEqual(["https://hue.example.ts.net/api/animations/stop", "https://hue.example.ts.net/lights/api/animations/stop"]);
  });

  test.each([
    ["the reason the server gives", '{"error":"bridge returned HTTP 503"}', 400, "bridge returned HTTP 503"],
    ["the status when there is no reason", "Bad Gateway", 502, "the web server answered HTTP 502"],
    ["what is wrong with an answer it cannot read", "{}", 200, "the web server gave an answer this version cannot read"],
  ])("fails with %s", async (_name, body, status, message) => {
    await expect(serverControl(URL_, answering(body, status)).stopEffect()).rejects.toThrow(message);
  });

  test("says that the work may be done when the server goes away in the middle", async () => {
    const ports: ClientPorts = { fetch: () => Promise.reject(new TypeError("socket closed")), timeout: never };
    await expect(serverControl(URL_, ports).applySpace("off")).rejects.toThrow("the web server stopped answering (socket closed), so it is not clear what was done");
  });
});
