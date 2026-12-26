import { readFileSync } from "node:fs";
import https from "node:https";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StreamHandlers } from "./hue-events.ts";
import type { HueCall, HueResponse } from "./ports.ts";

const caPath = join(dirname(fileURLToPath(import.meta.url)), "..", "certs", "hue-bridge-ca.pem");
const bridgeCa = readFileSync(caPath);
const REQUEST_TIMEOUT_MS = 10_000;

export type HueClient = {
  request: (call: HueCall, timeoutMs?: number) => Promise<HueResponse>;
  openStream: (call: { host: string; bridgeId: string; applicationKey: string }, handlers: StreamHandlers) => () => void;
  /** The connection pool for one bridge. */
  agentFor: (host: string, bridgeId?: string) => https.Agent;
};

/** Talks to bridges whose certificate comes from this root, on this port. Every call checks it before it sends the key. */
export function createHueClient({ ca = bridgeCa, port = 443 }: { ca?: string | Buffer; port?: number } = {}): HueClient {
  const agents = new Map<string, https.Agent>();

  function agentFor(host: string, bridgeId?: string): https.Agent {
    const expectedId = bridgeId?.toLowerCase();
    const key = `${host}\n${expectedId ?? ""}`;
    const cached = agents.get(key);
    if (cached !== undefined) return cached;
    const agent = new https.Agent({
      keepAlive: true,
      keepAliveMsecs: 15_000,
      maxSockets: 4,
      maxFreeSockets: 4,
      ...bridgeTls(expectedId, ca),
    });
    agents.set(key, agent);
    return agent;
  }

  /**
   * Opens the bridge event stream on its own socket, so it never holds one of the four request sockets. It has no timeout,
   * because a quiet house sends nothing. TCP keep-alive notices a bridge that lost power.
   */
  function openStream(call: { host: string; bridgeId: string; applicationKey: string }, handlers: StreamHandlers): () => void {
    const expectedId = call.bridgeId.toLowerCase();
    let closed = false;
    const close = (reason: string): void => {
      if (closed) return;
      closed = true;
      handlers.onClose(reason);
    };
    const req = https.request(
      {
        host: call.host,
        port,
        path: "/eventstream/clip/v2",
        method: "GET",
        agent: false,
        servername: expectedId,
        headers: { Accept: "text/event-stream", "hue-application-key": call.applicationKey },
        ...bridgeTls(expectedId, ca),
      },
      (res) => {
        if (res.statusCode !== 200) {
          close(`bridge returned HTTP ${res.statusCode ?? 0}`);
          req.destroy();
          return;
        }
        res.setEncoding("utf8");
        res.on("data", (text: string) => {
          if (!closed) handlers.onText(text);
        });
        res.on("error", (error) => close(error.message));
        res.on("close", () => close("bridge ended the stream"));
        handlers.onOpen();
      },
    );
    req.setSocketKeepAlive(true, 15_000);
    req.on("error", (error) => close(error.message));
    req.end();
    return () => {
      req.destroy();
      close("stopped");
    };
  }

  /** Fails when the bridge is silent for `timeoutMs`, while connecting or at any point after that. */
  async function request(call: HueCall, timeoutMs = REQUEST_TIMEOUT_MS): Promise<HueResponse> {
    const expectedId = call.bridgeId?.toLowerCase();
    const agent = agentFor(call.host, call.bridgeId);

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (call.body !== undefined) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(call.body));
    }
    if (call.applicationKey !== undefined) {
      headers["hue-application-key"] = call.applicationKey;
    }

    return await new Promise<HueResponse>((resolve, reject) => {
      const req = https.request(
        {
          host: call.host,
          port,
          path: call.path,
          method: call.method,
          agent,
          servername: expectedId,
          headers,
          // `setTimeout` below starts counting only once the socket is connected. This covers connecting.
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => {
            chunks.push(chunk);
          });
          res.on("end", () => {
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
            });
          });
          // Once an answer has begun, a lost connection is reported here and not on the request.
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.setTimeout(timeoutMs, () => {
        const error = new Error(`the Hue bridge did not answer within ${timeoutMs / 1000} seconds`);
        reject(error);
        req.destroy(error);
      });
      if (call.body !== undefined) req.write(call.body);
      req.end();
    });
  }

  return { request, openStream, agentFor };
}

export const { request: hueRequest, openStream: openHueStream, agentFor: bridgeAgent } = createHueClient();

/** Trusts only this root, and only a certificate named after the paired bridge. */
function bridgeTls(expectedId: string | undefined, ca: string | Buffer): Pick<https.AgentOptions, "ca" | "checkServerIdentity"> {
  return {
    ca,
    checkServerIdentity: (_host, cert) => {
      const rawCn = cert.subject.CN;
      const cn = (Array.isArray(rawCn) ? rawCn[0] : rawCn)?.toLowerCase() ?? "";
      if (!/^[0-9a-f]{16}$/.test(cn)) {
        return new Error(`bridge certificate name is not a bridge id: ${cn}`);
      }
      if (expectedId !== undefined && cn !== expectedId) {
        return new Error(`bridge certificate ${cn} does not match ${expectedId}`);
      }
      return undefined;
    },
  };
}
