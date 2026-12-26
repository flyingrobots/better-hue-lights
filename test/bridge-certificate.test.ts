import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { createHueClient, type HueClient } from "../src/hue-http.ts";

const BRIDGE = "001788fffe123456";
const OTHER_BRIDGE = "001788fffe654321";
const KEY = "app-key";

/** The kind of key a bridge has. LibreSSL, which macOS ships, does not store the curve by name unless asked, and Bun needs that. */
const NEW_KEY = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-pkeyopt", "ec_param_enc:named_curve", "-nodes"];

// Oracle: a real TLS server that writes down every request it reads. The certificates are made for this run, so no key is
// kept in the repository. Both roots have the Hue root's name, because a name proves nothing.
const folder = mkdtempSync(join(tmpdir(), "hue-certificates-"));
const root = makeRoot("root");
makeRoot("other-root");

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

/** A bridge with this name on its certificate, and what reached it. */
async function serve(name: string, signedBy = "root") {
  const received: string[] = [];
  const server = https.createServer(certificate(name, signedBy), (req, res) => {
    received.push(`${req.method} ${req.url} ${String(req.headers["hue-application-key"])}`);
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  /** Everything that reached it, once the last connection is gone, so that nothing can still be on its way. */
  const gone = () => new Promise<string[]>((resolve) => server.close(() => resolve(received)));
  return { port: address.port, received, gone };
}

/** Resolves with "accepted" or with why the call failed. */
type Send = (client: HueClient, bridgeId: string) => Promise<string>;

const senders: Array<[string, string, Send]> = [
  ["a request", "PUT /clip/v2/resource/light/a", (client, bridgeId) => outcome(client.request({ method: "PUT", host: "127.0.0.1", path: "/clip/v2/resource/light/a", bridgeId, applicationKey: KEY, body: "{}" }))],
  ["the event stream", "GET /eventstream/clip/v2", (client, bridgeId) => new Promise((resolve) => {
    client.openStream({ host: "127.0.0.1", bridgeId, applicationKey: KEY }, { onOpen: () => resolve("accepted"), onText: () => undefined, onClose: resolve });
  })],
];

describe.each(senders)("the bridge's certificate, for %s", (_name, line, send) => {
  test.each([
    ["the paired bridge", BRIDGE, BRIDGE],
    ["the paired bridge, with its ID stored in upper case", BRIDGE, BRIDGE.toUpperCase()],
    ["the paired bridge, with its ID in upper case on the certificate", BRIDGE.toUpperCase(), BRIDGE],
  ])("is accepted from %s", async (_case, name, paired) => {
    const { port, received } = await serve(name);
    expect(await send(createHueClient({ ca: root, port }), paired)).toBe("accepted");
    expect(received).toEqual([`${line} ${KEY}`]);
  });

  test.each([
    ["another bridge", OTHER_BRIDGE, `bridge certificate ${OTHER_BRIDGE} does not match ${BRIDGE}`],
    ["something that is not a bridge", "nas.example.com", "bridge certificate name is not a bridge id: nas.example.com"],
    ["something whose name only starts with the ID", `${BRIDGE}.example.com`, `bridge certificate name is not a bridge id: ${BRIDGE}.example.com`],
  ])("is refused from %s, before the key is sent", async (_case, name, reason) => {
    const { port, gone } = await serve(name);
    expect(await send(createHueClient({ ca: root, port }), BRIDGE)).toBe(reason);
    expect(await gone()).toEqual([]);
  });

  test("is refused with the right name but from an unknown issuer, before the key is sent", async () => {
    const { port, gone } = await serve(BRIDGE, "other-root");
    expect(await send(createHueClient({ ca: root, port }), BRIDGE)).toMatch(/certificate|issuer|signature/i);
    expect(await gone()).toEqual([]);
  });

  test("is refused from any other root when none is given", async () => {
    const { port, gone } = await serve(BRIDGE);
    expect(await send(createHueClient({ port }), BRIDGE)).toMatch(/certificate|issuer|signature/i);
    expect(await gone()).toEqual([]);
  });
});

test("the default root is Hue's own, and not the public ones", () => {
  const { ca } = createHueClient().agentFor("127.0.0.1").options;
  expect(new X509Certificate(ca as Buffer).subject).toBe("C=NL\nO=Philips Hue\nCN=root-bridge");
});

describe("the bridge's certificate at a first pairing, when its ID is not known yet", () => {
  const ask = { method: "GET", host: "127.0.0.1", path: "/api/config" } as const;

  test("is accepted from any bridge", async () => {
    const { port, received } = await serve(OTHER_BRIDGE);
    expect(await outcome(createHueClient({ ca: root, port }).request(ask))).toBe("accepted");
    expect(received).toHaveLength(1);
  });

  test.each([
    ["something that is not a bridge", "nas.example.com", "root", /not a bridge id/],
    ["an unknown issuer", BRIDGE, "other-root", /certificate|issuer|signature/i],
  ])("is refused from %s", async (_case, name, signedBy, reason) => {
    const { port, gone } = await serve(name, signedBy);
    expect(await outcome(createHueClient({ ca: root, port }).request(ask))).toMatch(reason);
    expect(await gone()).toEqual([]);
  });
});

function outcome(request: Promise<unknown>): Promise<string> {
  return request.then(() => "accepted", (error: unknown) => (error instanceof Error ? error.message : String(error)));
}

function makeRoot(file: string): string {
  openssl(["req", "-x509", ...NEW_KEY, "-keyout", `${file}.key`, "-out", `${file}.pem`, "-subj", "/C=NL/O=Philips Hue/CN=root-bridge", "-days", "2"]);
  return readFileSync(join(folder, `${file}.pem`), "utf8");
}

function certificate(name: string, signedBy: string): { key: string; cert: string } {
  const file = `${name}-${signedBy}`;
  openssl(["req", "-new", ...NEW_KEY, "-keyout", `${file}.key`, "-out", `${file}.csr`, "-subj", `/C=NL/O=Philips Hue/CN=${name}`]);
  openssl(["x509", "-req", "-in", `${file}.csr`, "-CA", `${signedBy}.pem`, "-CAkey", `${signedBy}.key`, "-CAcreateserial", "-out", `${file}.pem`, "-days", "2"]);
  return { key: readFileSync(join(folder, `${file}.key`), "utf8"), cert: readFileSync(join(folder, `${file}.pem`), "utf8") };
}

function openssl(args: string[]): void {
  const { status, stderr, error } = spawnSync("openssl", args, { cwd: folder, encoding: "utf8" });
  if (status !== 0) throw new Error(`openssl ${args[0]} failed: ${error?.message ?? stderr}`);
}
