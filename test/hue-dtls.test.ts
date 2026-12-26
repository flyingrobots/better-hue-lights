import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, test } from "bun:test";
import { openHueDtls } from "../src/hue-dtls.ts";

// Oracle: OpenSSL's own DTLS server stands in for the bridge. LibreSSL, which macOS ships, has no PSK server.
const openssl = ["openssl", "/opt/homebrew/bin/openssl", "/usr/local/bin/openssl"].find((path) => /^OpenSSL [3-9]/.test(spawnSync(path, ["version"]).stdout?.toString() ?? ""));
const KEY = "00112233445566778899aabbccddeeff";
const target = { host: "127.0.0.1", identity: "app-key", psk: Buffer.from(KEY, "hex") };

let stopServer = (): void => undefined;
afterEach(() => stopServer());

async function serve() {
  const child = spawn(openssl!, ["s_server", "-dtls1_2", "-4", "-accept", "127.0.0.1:0", "-nocert", "-psk", KEY, "-psk_identity", target.identity, "-cipher", "PSK-AES128-GCM-SHA256"]);
  stopServer = () => child.kill();
  let output = "";
  const waiting: Array<() => void> = [];
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("latin1");
    waiting.forEach((check) => check());
  });
  const seen = (pattern: RegExp) =>
    new Promise<RegExpExecArray>((resolve) => {
      const check = () => {
        const match = pattern.exec(output);
        if (match !== null) resolve(match);
      };
      waiting.push(check);
      check();
    });
  const port = Number((await seen(/ACCEPT \S*?:(\d+)/))[1]);
  return { port, seen };
}

describe.skipIf(openssl === undefined)("DTLS link to a real server", () => {
  test("carries a packet to a DTLS 1.2 PSK server, then closes without a report", async () => {
    const server = await serve();
    const reasons: string[] = [];
    const link = await openHueDtls(target, (reason) => reasons.push(reason), { port: server.port });
    link.send(Buffer.from("HueStream-hello\n"));
    await server.seen(/HueStream-hello/);
    await link.close();
    await link.close();
    link.send(Buffer.from("too late"));
    expect(reasons).toEqual([]);
  });

  test("refuses a wrong key without naming it", async () => {
    const server = await serve();
    const wrong = { ...target, psk: Buffer.alloc(16, 0xff) };
    const error = await openHueDtls(wrong, () => undefined, { port: server.port, handshakeMs: 150 }).then(() => null, (failure: Error) => failure);
    expect(error?.message).toStartWith("could not open the bridge's streaming port: ");
    expect(error?.message).not.toContain("ff".repeat(16));
  });
});

/** A socket that does what `script` says, one entry per handshake. */
function scripted(script: Array<"connected" | "timeout">) {
  const sockets: EventEmitter[] = [];
  const sent: string[] = [];
  const createSocket = () => {
    const socket = Object.assign(new EventEmitter(), {
      send: (packet: Buffer) => void sent.push(packet.toString()),
      close: () => void queueMicrotask(() => socket.emit("close")),
    });
    const outcome = script[sockets.length];
    sockets.push(socket);
    queueMicrotask(() => (outcome === "connected" ? socket.emit("connected") : socket.emit("error", new Error("The DTLS handshake timed out"))));
    return socket;
  };
  return { sockets, sent, createSocket };
}

describe("DTLS link", () => {
  test("tries a lost handshake again", async () => {
    const { sockets, sent, createSocket } = scripted(["timeout", "timeout", "connected"]);
    const link = await openHueDtls(target, () => undefined, { createSocket });
    link.send(Buffer.from("hi"));
    expect([sockets.length, sent]).toEqual([3, ["hi"]]);
  });

  test("gives up after three handshakes", async () => {
    const { sockets, createSocket } = scripted(["timeout", "timeout", "timeout", "connected"]);
    await expect(openHueDtls(target, () => undefined, { createSocket })).rejects.toThrow("streaming port: The DTLS handshake timed out");
    expect(sockets).toHaveLength(3);
  });

  test.each([
    ["the bridge closes it", (socket: EventEmitter) => socket.emit("close"), "the bridge ended the stream"],
    ["the network fails", (socket: EventEmitter) => socket.emit("error", new Error("send EHOSTUNREACH")), "send EHOSTUNREACH"],
  ])("reports its end once when %s, and is not used again", async (_name, endIt, reason) => {
    const { sockets, sent, createSocket } = scripted(["connected"]);
    const reasons: string[] = [];
    const link = await openHueDtls(target, (why) => reasons.push(why), { createSocket });
    endIt(sockets[0]!);
    sockets[0]!.emit("close");
    link.send(Buffer.from("late"));
    await link.close();
    expect([reasons, sent]).toEqual([[reason], []]);
  });
});
