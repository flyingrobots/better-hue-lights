import { describe, expect, test } from "bun:test";
import { linkSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { productionDeps, runCli } from "../src/cli.ts";
import type { CliDeps } from "../src/ports.ts";
import type { Signalled, SignalRequest } from "../src/signal.ts";
import { createSpatialRig } from "./support/spatial-bridge.ts";

const APPLICATION_KEY = "test-application-key-do-not-leak";
const CLIENT_KEY = "test-client-key-do-not-leak";

function scratchConfig(): string {
  return mkdtempSync(join(tmpdir(), "better-hue-lights-"));
}

function memoryDeps(overrides: Partial<CliDeps> = {}): {
  deps: CliDeps;
  stdout: string[];
  stderr: string[];
  stored: { value: string | null };
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const stored = { value: null as string | null };
  const deps: CliDeps = {
    stdout: (line) => {
      stdout.push(line);
    },
    stderr: (line) => {
      stderr.push(line);
    },
    configDir: scratchConfig(),
    hostname: "test-host",
    now: () => 0,
    sleep: async () => {},
    locateBridges: async () => [
      {
        name: "Hue Bridge",
        host: "bridge.local",
        bridgeId: "001788fffe123456",
        modelId: "BSB002",
      },
    ],
    request: async (call) => {
      if (call.path === "/api/config") {
        return {
          status: 200,
          body: JSON.stringify({
            name: "Hue Bridge",
            bridgeid: "001788FFFE123456",
            modelid: "BSB002",
          }),
        };
      }
      if (call.method === "POST" && call.path === "/api") {
        return {
          status: 200,
          body: JSON.stringify([
            {
              success: {
                username: APPLICATION_KEY,
                clientkey: CLIENT_KEY,
              },
            },
          ]),
        };
      }
      if (call.path === "/clip/v2/resource/light") {
        return {
          status: 200,
          body: JSON.stringify({
            errors: [],
            data: [
              {
                id: "light-1",
                metadata: { name: "Desk" },
                on: { on: true },
                dimming: { brightness: 40 },
              },
            ],
          }),
        };
      }
      if (call.method === "PUT" && call.path === "/clip/v2/resource/light/light-1") {
        return { status: 200, body: JSON.stringify({ errors: [], data: [{ rid: "light-1", rtype: "light" }] }) };
      }
      return { status: 404, body: JSON.stringify({ errors: [{ description: "missing" }], data: [] }) };
    },
    readCredentials: () => stored.value,
    writeCredentials: async (text) => {
      stored.value = text;
    },
    ...overrides,
  };
  return { deps, stdout, stderr, stored };
}

function parseLines(lines: string[]): unknown[] {
  return lines.map((line) => JSON.parse(line) as unknown);
}

function outputSchema(name: string): z.ZodType {
  return z.fromJSONSchema(JSON.parse(readFileSync(join(import.meta.dir, "..", "schemas", `better-hue-lights.cli.${name}.schema.json`), "utf8")) as Parameters<typeof z.fromJSONSchema>[0]);
}

function schemaId(value: unknown): string {
  if (typeof value !== "object" || value === null || !("_schema" in value)) {
    throw new Error("line is missing _schema");
  }
  const schema = (value as { _schema: unknown })._schema;
  if (typeof schema !== "object" || schema === null || !("id" in schema)) {
    throw new Error("line _schema is missing id");
  }
  const id = (schema as { id: unknown }).id;
  if (typeof id !== "string") throw new Error("schema id is not a string");
  return id;
}

describe("CLI output contract", () => {
  test("help emits only JSON lines with schema ids", async () => {
    const { deps, stdout, stderr } = memoryDeps();
    const code = await runCli(["--help"], deps);
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout.length).toBeGreaterThan(0);
    for (const line of stdout) {
      expect(line.includes("\n")).toBe(false);
      const parsed = JSON.parse(line) as unknown;
      expect(schemaId(parsed).startsWith("better-hue-lights.cli.")).toBe(true);
    }
  });

  test("human help is prose only when --human is set", async () => {
    const { deps, stdout } = memoryDeps();
    const code = await runCli(["--human", "--help"], deps);
    expect(code).toBe(0);
    expect(stdout.join("\n")).toContain("better-hue-lights");
    expect(() => JSON.parse(stdout[0] ?? "")).toThrow();
  });

  test("both forms of help name every command in the usage", async () => {
    const machine = memoryDeps();
    await runCli(["--help"], machine.deps);
    const human = memoryDeps();
    await runCli(["--human", "--help"], human.deps);
    const usage = "<discover|pair|lights|set|command|signal>";
    expect((JSON.parse(machine.stdout[0] ?? "") as { usage?: string }).usage).toContain(usage);
    expect(human.stdout[1]).toContain(usage);
  });

  test("help for command names the schema of its result", async () => {
    const { deps, stdout } = memoryDeps();
    await runCli(["command", "--help"], deps);
    expect((JSON.parse(stdout[1] ?? "") as { output?: string }).output).toBe("better-hue-lights.cli.command_result");
  });

  test("--schema prints every schema file", async () => {
    const { deps, stdout } = memoryDeps();
    expect(await runCli(["--schema"], deps)).toBe(0);
    expect(stdout.length).toBe(readdirSync(join(import.meta.dir, "..", "schemas")).length);
    expect(stdout.map((line) => (JSON.parse(line) as { document: { $id: string } }).document.$id)).toContain("better-hue-lights.cli.command_result");
  });

  test("unknown command exits 2 with a schema error line", async () => {
    const { deps, stderr } = memoryDeps();
    const code = await runCli(["explode"], deps);
    expect(code).toBe(2);
    expect(stderr.length).toBe(1);
    const parsed = JSON.parse(stderr[0] ?? "") as { kind?: string };
    expect(parsed.kind).toBe("error");
    expect(schemaId(parsed)).toBe("better-hue-lights.cli.error");
  });
});

describe("discover", () => {
  test("reports the located bridge without contacting a key", async () => {
    const { deps, stdout } = memoryDeps();
    const code = await runCli(["discover"], deps);
    expect(code).toBe(0);
    const lines = parseLines(stdout) as Array<{ kind: string; bridgeId: string; host: string }>;
    expect(lines).toHaveLength(1);
    expect(lines[0]?.kind).toBe("bridge");
    expect(lines[0]?.bridgeId).toBe("001788FFFE123456");
    expect(lines[0]?.host).toBe("bridge.local");
  });
});

describe("pair", () => {
  test("stores the application key and never prints it", async () => {
    const { deps, stdout, stderr, stored } = memoryDeps();
    const code = await runCli(["pair", "--bridge", "bridge.local"], deps);
    expect(code).toBe(0);
    expect(stored.value).not.toBeNull();
    expect(stored.value).toContain(APPLICATION_KEY);
    const printed = [...stdout, ...stderr].join("\n");
    expect(printed.includes(APPLICATION_KEY)).toBe(false);
    expect(printed.includes(CLIENT_KEY)).toBe(false);
    const paired = JSON.parse(stdout.at(-1) ?? "") as { kind: string; bridgeId: string };
    expect(paired.kind).toBe("paired");
    expect(paired.bridgeId).toBe("001788FFFE123456");
  });

  test("keeps asking while the link button is unpressed, then pairs", async () => {
    let attempts = 0;
    const { deps, stdout } = memoryDeps({
      request: async (call) => {
        if (call.path === "/api/config") {
          return {
            status: 200,
            body: JSON.stringify({
              name: "Hue Bridge",
              bridgeid: "001788FFFE123456",
              modelid: "BSB002",
            }),
          };
        }
        if (call.method === "POST" && call.path === "/api") {
          attempts += 1;
          if (attempts < 3) {
            return {
              status: 200,
              body: JSON.stringify([
                { error: { type: 101, address: "", description: "link button not pressed" } },
              ]),
            };
          }
          return {
            status: 200,
            body: JSON.stringify([
              { success: { username: APPLICATION_KEY, clientkey: CLIENT_KEY } },
            ]),
          };
        }
        return { status: 404, body: "{}" };
      },
    });
    const code = await runCli(["pair", "--bridge", "bridge.local", "--timeout", "10"], deps);
    expect(code).toBe(0);
    expect(attempts).toBe(3);
    const kinds = (parseLines(stdout) as Array<{ kind: string }>).map((line) => line.kind);
    expect(kinds.includes("pair_waiting")).toBe(true);
    expect(kinds.at(-1)).toBe("paired");
  });
});

describe("the key file", () => {
  /** Pairs with the real file code, in a folder of its own. */
  async function pairInto(configDir: string) {
    const { readCredentials, writeCredentials } = productionDeps(undefined, configDir);
    const { deps, stdout } = memoryDeps({ configDir, readCredentials, writeCredentials });
    expect(await runCli(["pair", "--bridge", "bridge.local"], deps)).toBe(0);
    const { credentialsPath: path } = JSON.parse(stdout.at(-1) ?? "") as { credentialsPath: string };
    return { path, keys: readCredentials() };
  }

  const modeOf = (path: string) => statSync(path).mode & 0o777;

  test("is private to this user, in a folder that is too, and leaves nothing else there", async () => {
    const configDir = join(scratchConfig(), "new", "folder");
    const { path, keys } = await pairInto(configDir);
    expect(path).toBe(join(configDir, "credentials.json"));
    expect(keys).toContain(APPLICATION_KEY);
    expect([modeOf(configDir), modeOf(path)]).toEqual([0o700, 0o600]);
    expect(readdirSync(configDir)).toEqual(["credentials.json"]);
  });

  test("becomes private when the old one was open to others", async () => {
    const configDir = scratchConfig();
    writeFileSync(join(configDir, "credentials.json"), "old keys", { mode: 0o644 });
    const { path, keys } = await pairInto(configDir);
    expect(keys).toContain(APPLICATION_KEY);
    expect(modeOf(path)).toBe(0o600);
  });

  // Oracle: a second name for the old file. It still has the old keys only if nothing was written into that file, and then
  // an interrupted write cannot damage it.
  test("is replaced in one step, never written over", async () => {
    const configDir = scratchConfig();
    const old = join(configDir, "second-name");
    writeFileSync(join(configDir, "credentials.json"), "old keys", { mode: 0o600 });
    linkSync(join(configDir, "credentials.json"), old);
    await pairInto(configDir);
    expect(readFileSync(old, "utf8")).toBe("old keys");
  });
});

describe("lights", () => {
  test("lists lights after credentials exist", async () => {
    const { deps, stdout, stored } = memoryDeps();
    stored.value = JSON.stringify({
      bridgeHost: "bridge.local",
      bridgeId: "001788FFFE123456",
      applicationKey: APPLICATION_KEY,
      clientKey: CLIENT_KEY,
    });
    const code = await runCli(["lights"], deps);
    expect(code).toBe(0);
    const light = JSON.parse(stdout[0] ?? "") as {
      kind: string;
      id: string;
      name: string;
      on: boolean;
      brightness: number;
    };
    expect(light.kind).toBe("light");
    expect(light.id).toBe("light-1");
    expect(light.name).toBe("Desk");
    expect(light.on).toBe(true);
    expect(light.brightness).toBe(40);
    expect(stdout.join("\n").includes(APPLICATION_KEY)).toBe(false);
  });

  test("refuses to list lights before pairing", async () => {
    const { deps, stderr } = memoryDeps();
    const code = await runCli(["lights"], deps);
    expect(code).toBe(1);
    const err = JSON.parse(stderr[0] ?? "") as { code: string };
    expect(err.code).toBe("not_paired");
  });

  test("turns a light off", async () => {
    const puts: string[] = [];
    const { deps, stored } = memoryDeps({
      request: async (call) => {
        if (call.method === "PUT") {
          puts.push(call.body ?? "");
          return { status: 200, body: JSON.stringify({ errors: [], data: [] }) };
        }
        return { status: 404, body: "{}" };
      },
    });
    stored.value = JSON.stringify({
      bridgeHost: "bridge.local",
      bridgeId: "001788FFFE123456",
      applicationKey: APPLICATION_KEY,
      clientKey: CLIENT_KEY,
    });
    const code = await runCli(["set", "light-1", "--off"], deps);
    expect(code).toBe(0);
    expect(puts).toEqual([JSON.stringify({ on: { on: false } })]);
  });

  test.each([
    ["no warning", [], "Updated light-1"],
    ["the bridge's warning", ["light-1 may not have followed"], "Updated light-1. Warning: light-1 may not have followed"],
  ])("set reports %s, in a line that fits its schema", async (_name, warnings, human) => {
    const { deps, stored, stdout } = memoryDeps({
      request: async () => ({ status: 200, body: JSON.stringify({ errors: warnings.map((description) => ({ description })), data: [] }) }),
    });
    stored.value = JSON.stringify({ bridgeHost: "bridge.local", bridgeId: "001788FFFE123456", applicationKey: APPLICATION_KEY, clientKey: CLIENT_KEY });
    expect(await runCli(["set", "light-1", "--off"], deps)).toBe(0);
    await runCli(["--human", "set", "light-1", "--off"], deps);
    const line: unknown = JSON.parse(stdout[0] ?? "");
    expect(line).toMatchObject({ kind: "light_set", id: "light-1", warnings });
    expect(outputSchema("light-set").safeParse(line).error).toBeUndefined();
    expect(stdout[1]).toBe(human);
  });

  describe("signal", () => {
    const answer = { target: "Living room", lamps: ["Desk", "Shelf"], status: "done", warnings: [] };
    /** Runs one command line, and says what the lights were asked for. */
    async function signal(argv: string[], result: Partial<Signalled> = {}) {
      const asked: SignalRequest[] = [];
      const { deps, stdout, stderr } = memoryDeps({
        signal: async (request) => {
          asked.push(request);
          return { ...answer, status: "done", ...result };
        },
      });
      return { code: await runCli(argv, deps), asked, stdout, stderr };
    }

    test("reports what it did, in a line that fits its schema", async () => {
      const { code, asked, stdout } = await signal(["signal", "living", "room"]);
      expect([code, asked]).toEqual([0, [{ target: "living room" }]]);
      const line: unknown = JSON.parse(stdout[0] ?? "");
      expect(line).toEqual({ _schema: { id: "better-hue-lights.cli.signal", version: "1.0.0" }, kind: "signal", ...answer });
      expect(outputSchema("signal").safeParse(line).error).toBeUndefined();
    });

    test("passes on its color, pulses and style", async () => {
      const { asked } = await signal(["signal", "desk", "--color", "red", "--pulses", "3", "--style", "pulse"]);
      expect(asked).toEqual([{ target: "desk", color: "red", pulses: 3, style: "pulse" }]);
    });

    test.each([
      ["done", {}, "Signaled Living room, 2 lamps"],
      ["done with one lamp and a warning", { lamps: ["Desk"], warnings: ["Desk may not have followed"] }, "Signaled Living room, 1 lamp. Warning: Desk may not have followed"],
      ["cancelled", { status: "cancelled" as const }, "The signal on Living room ended early, because something else needed its lamps"],
    ])("that is %s reads well", async (_name, result, line) => {
      expect((await signal(["--human", "signal", "desk"], result)).stdout).toEqual([line]);
    });

    test.each([
      ["no target", ["signal"], 2, "signal needs"],
      ["an unknown color", ["signal", "desk", "--color", "mauve"], 1, "--color needs one of amber, green, red, blue"],
      ["a color without a value", ["signal", "desk", "--color"], 1, "--color needs one of"],
      ["too many pulses", ["signal", "desk", "--pulses", "5"], 1, "--pulses needs a number from 1 to 4"],
      ["no pulses", ["signal", "desk", "--pulses", "0"], 1, "--pulses needs a number from 1 to 4"],
      ["an unknown style", ["signal", "desk", "--style", "strobe"], 1, "--style needs one of breathe, pulse"],
    ])("with %s is refused", async (_name, argv, code, message) => {
      const run = await signal(argv);
      expect([run.code, run.asked]).toEqual([code, []]);
      expect(run.stderr.join()).toContain(message);
    });

    async function signalWithKeysIn(configDir: string): Promise<string> {
      const { deps, stderr } = memoryDeps();
      const { signal: real } = productionDeps(undefined, configDir);
      expect(await runCli(["signal", "desk"], { ...deps, ...(real === undefined ? {} : { signal: () => real({ target: "desk" }) }) })).toBe(1);
      return stderr.join();
    }

    test("without a bridge says that none is paired", async () => {
      expect(await signalWithKeysIn(scratchConfig())).toContain("not paired");
    });

    test("opens the bridge with the keys in its own config folder", async () => {
      const configDir = scratchConfig();
      writeFileSync(join(configDir, "credentials.json"), "{}");
      const message = await signalWithKeysIn(configDir);
      expect(message).not.toBe("");
      expect(message).not.toContain("not paired");
    });
  });

  test("command puts the bridge's warning in its result", async () => {
    const rig = createSpatialRig();
    rig.trouble["group-room-living"] = "warns";
    const { deps, stdout } = memoryDeps();
    const { executeText } = productionDeps(() => rig.session);
    expect(await runCli(["command", "turn the living room off"], { ...deps, ...(executeText === undefined ? {} : { executeText }) })).toBe(0);
    const line: unknown = JSON.parse(stdout[0] ?? "");
    expect(line).toMatchObject({ kind: "command_result", result: { room: "Living room", on: false, warnings: ["group-room-living may not have followed"] } });
    expect(outputSchema("command-result").safeParse(line).error).toBeUndefined();
  });
});
