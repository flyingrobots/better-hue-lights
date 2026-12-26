import { lookup } from "node:dns/promises";
import type { EventEmitter } from "node:events";
import { dtls } from "node-dtls-client";
import type { EntertainmentLink, LinkTarget } from "./entertainment.ts";

const ATTEMPTS = 3;

export type DtlsOptions = {
  port: number;
  handshakeMs: number;
  createSocket: (options: dtls.Options) => EventEmitter & Pick<dtls.Socket, "send" | "close">;
};

const bridgeOptions: DtlsOptions = { port: 2100, handshakeMs: 1_500, createSocket: dtls.createSocket };

/** Opens the bridge's streaming port with DTLS 1.2 and a pre-shared key. */
export async function openHueDtls(target: LinkTarget, onClosed: (reason: string) => void, options: Partial<DtlsOptions> = {}): Promise<EntertainmentLink> {
  // Resolved once, because the library would otherwise look the name up again for every packet.
  const { address } = await lookup(target.host, 4);
  // The library never resends a lost handshake packet, so a new handshake stands in for that.
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await connect(address, { ...bridgeOptions, ...options }, target, onClosed);
    } catch (error) {
      if (attempt === ATTEMPTS) throw new Error(`could not open the bridge's streaming port: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function connect(address: string, { port, handshakeMs, createSocket }: DtlsOptions, target: LinkTarget, onClosed: (reason: string) => void): Promise<EntertainmentLink> {
  return new Promise((resolve, reject) => {
    const socket = createSocket({
      type: "udp4",
      address,
      port,
      psk: { [target.identity]: target.psk },
      ciphers: ["TLS_PSK_WITH_AES_128_GCM_SHA256"],
      timeout: handshakeMs,
    });
    let state: "opening" | "open" | "closing" | "closed" = "opening";
    let finishClose = (): void => undefined;
    const end = (reason: string): void => {
      const was = state;
      state = "closed";
      if (was === "opening") reject(new Error(reason));
      if (was === "open") onClosed(reason);
      if (was === "closing") finishClose();
    };
    // The library throws when a closed socket is used, so nothing below touches it unless it is open.
    const link: EntertainmentLink = {
      send: (packet) => {
        if (state === "open") socket.send(packet);
      },
      close: () =>
        new Promise((done) => {
          if (state !== "open") return done();
          state = "closing";
          finishClose = done;
          socket.close();
        }),
    };
    socket.on("connected", () => {
      state = "open";
      resolve(link);
    });
    socket.on("error", (error: Error) => end(error.message));
    socket.on("close", () => end("the bridge ended the stream"));
  });
}
