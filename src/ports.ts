import type { Signalled, SignalRequest } from "./signal.ts";

export type BridgeSighting = {
  name: string;
  host: string;
  bridgeId: string;
  modelId: string;
};

export type HueCall = {
  method: "GET" | "POST" | "PUT";
  host: string;
  path: string;
  bridgeId?: string;
  applicationKey?: string;
  body?: string;
};

export type HueResponse = {
  status: number;
  body: string;
};

export type CliDeps = {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  configDir: string;
  hostname: string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  locateBridges: () => Promise<BridgeSighting[]>;
  request: (call: HueCall) => Promise<HueResponse>;
  readCredentials: () => string | null;
  writeCredentials: (text: string) => Promise<void>;
  executeText?: (text: string) => Promise<unknown>;
  /** Blinks lamps, and answers once they are back. */
  signal?: (request: SignalRequest) => Promise<Signalled>;
  /** Waits for the effect that `executeText` started, if any, and for its lamps to be put back. Rejects with what cut it short. */
  finishEffect?: () => Promise<void>;
};
