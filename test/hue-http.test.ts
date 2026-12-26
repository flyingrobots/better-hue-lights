import { afterEach, describe, expect, spyOn, test } from "bun:test";
import http, { type RequestListener } from "node:http";
import https from "node:https";
import { bridgeAgent, hueRequest } from "../src/hue-http.ts";

describe("hue HTTP agents", () => {
  test("reuses one keep-alive agent for the same bridge", () => {
    const first = bridgeAgent("192.168.1.2", "001788FFFE123456");
    const second = bridgeAgent("192.168.1.2", "001788fffe123456");
    expect(second).toBe(first);
    expect(Reflect.get(first, "keepAlive")).toBe(true);
    expect(Reflect.get(first, "keepAliveMsecs")).toBe(15_000);
    expect(first.maxSockets).toBe(4);
    expect(first.maxFreeSockets).toBe(4);
  });

  test("uses a separate agent for a different bridge id", () => {
    const first = bridgeAgent("192.168.1.2", "aaaaaaaaaaaaaaaa");
    const second = bridgeAgent("192.168.1.2", "bbbbbbbbbbbbbbbb");
    expect(second).not.toBe(first);
  });
});

describe("hue requests", () => {
  const call = { method: "GET", host: "bridge.example", path: "/clip/v2/resource/light" } as const;
  const cleanups: Array<() => void> = [];
  afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

  /** A server on this machine in place of the bridge, without TLS, since only the bridge has a certificate the client trusts. */
  async function serve(answer: RequestListener) {
    const server = http.createServer(answer);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    const { port } = address;
    const asked: https.RequestOptions[] = [];
    const request = spyOn(https, "request").mockImplementation(((options: https.RequestOptions, onAnswer: (res: http.IncomingMessage) => void) => {
      asked.push(options);
      return http.request({ ...options, protocol: "http:", host: "127.0.0.1", port, agent: false }, onAnswer);
    }) as typeof https.request);
    cleanups.push(() => {
      request.mockRestore();
      server.closeAllConnections();
      server.close();
    });
    return asked;
  }

  test("return the status and the whole body", async () => {
    await serve((_req, res) => {
      res.statusCode = 207;
      res.write('{"data":');
      res.end("[]}");
    });
    expect(await hueRequest(call)).toEqual({ status: 207, body: '{"data":[]}' });
  });

  test("get ten seconds unless told otherwise", async () => {
    const asked = await serve((_req, res) => void res.end("{}"));
    await hueRequest(call);
    expect(asked.map(({ timeout }) => timeout)).toEqual([10_000]);
  });

  test.each<[string, RequestListener]>([
    ["never answers", () => undefined],
    ["stops halfway through its answer", (_req, res) => void res.write('{"data":')],
  ])("fail with a clear error when the bridge %s", async (_name, answer) => {
    await serve(answer);
    expect(await failure(hueRequest(call, 60))).toBe("the Hue bridge did not answer within 0.06 seconds");
  });

  test("fail when the bridge hangs up halfway through its answer", async () => {
    await serve((_req, res) => {
      res.write('{"data":');
      setImmediate(() => res.destroy());
    });
    expect(await failure(hueRequest(call))).toMatch(/aborted|hang up|closed|ECONNRESET/i);
  });
});

/** `expect().rejects` blocks the runner while it waits, so a request that hangs would never reach the test's own timeout. */
function failure(request: Promise<unknown>): Promise<string> {
  return request.then(() => "it answered", (error: unknown) => (error instanceof Error ? error.message : String(error)));
}
