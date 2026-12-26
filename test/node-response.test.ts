import { afterEach, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import { writeResponse } from "../src/node-response.ts";

let server: Server | null = null;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
});

describe("writing a response through node:http", () => {
  test("an event stream reaches the client before it ends", async () => {
    let push: (text: string) => void = () => undefined;
    let cancelled = () => undefined as void;
    const closed = new Promise<void>((resolve) => {
      cancelled = resolve;
    });
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        push = (text) => controller.enqueue(new TextEncoder().encode(text));
      },
      cancel: () => cancelled(),
    });
    const url = await serve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    const abort = new AbortController();
    const response = await fetch(url, { signal: abort.signal });
    const reader = response.body!.getReader();
    push("data: 1\n\n");
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 1\n\n");
    push("data: 2\n\n");
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 2\n\n");
    abort.abort();
    await closed;
  });

  test("an ordinary response is sent whole", async () => {
    const url = await serve(new Response("hello", { status: 201, headers: { "content-type": "text/plain" } }));
    const response = await fetch(url);
    expect([response.status, await response.text()]).toEqual([201, "hello"]);
  });
});

async function serve(response: Response): Promise<string> {
  const started = createServer((_req, res) => void writeResponse(res, response));
  server = started;
  await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
  const address = started.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}/`;
}
