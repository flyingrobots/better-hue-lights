import type { ServerResponse } from "node:http";

/** Sends a web Response through node:http. An event stream is passed on as it arrives, and everything else is sent whole. */
export async function writeResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  if (response.body !== null && response.headers.get("content-type")?.startsWith("text/event-stream") === true) {
    await streamBody(res, response.body);
    return;
  }
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function streamBody(res: ServerResponse, body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  const gone = new Promise<void>((resolve) => {
    res.once("close", () => {
      void reader.cancel().catch(() => undefined);
      resolve();
    });
  });
  res.flushHeaders();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await Promise.race([gone, new Promise<void>((resolve) => res.once("drain", resolve))]);
    }
    res.end();
  } catch {
    // The headers are already out, so the only honest signal left is to drop the connection.
    res.destroy();
  }
}
