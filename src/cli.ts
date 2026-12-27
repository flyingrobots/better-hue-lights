#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { hostname as osHostname } from "node:os";
import { join } from "node:path";
import { openControl } from "./control-host.ts";
import { credentialsPath, defaultConfigDir } from "./config-dir.ts";
import { openSession, type HueSession } from "./hue-session.ts";
import { bridgeConfigSchema, deviceType, parseLightList, parsePairResponse } from "./bridge-payloads.ts";
import { clipWarnings } from "./clip-result.ts";
import { parseCredentials, serializeCredentials } from "./credentials.ts";
import { hueRequest } from "./hue-http.ts";
import { openLamps } from "./lamp-host.ts";
import { locateBridges } from "./locate-bridges.ts";
import { schemaRef, type CliMessage, type ErrorMessage } from "./messages.ts";
import type { BridgeSighting, CliDeps } from "./ports.ts";
import { writePrivateFile } from "./private-file.ts";
import { lampStops, shutDownOn } from "./shutdown.ts";
import { MAX_PULSES, SIGNAL_COLORS, SIGNAL_STYLES, type SignalRequest } from "./signal.ts";

const COMMANDS = ["discover", "pair", "lights", "set", "command", "signal"] as const;
type CommandName = (typeof COMMANDS)[number];

type ParsedArgs = {
  human: boolean;
  help: boolean;
  schema: boolean;
  command: string | null;
  bridge: string | null;
  timeoutSec: number;
  lightId: string | null;
  on: boolean | null;
  brightness: number | null;
  /** How to signal, as far as the flags say. */
  signal: Omit<SignalRequest, "target">;
  words: string[];
};

export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  try {
    const args = parseArgs(argv);
    if (args.schema) {
      emitSchema(deps, args.human);
      return 0;
    }
    if (args.help || args.command === null) {
      emitHelp(deps, args.human, args.command);
      return args.command === null && !args.help ? 2 : 0;
    }
    if (!isCommand(args.command)) {
      return fail(deps, args.human, 2, "usage", `unknown command: ${args.command}`);
    }
    switch (args.command) {
      case "discover":
        return await discover(deps, args.human);
      case "pair":
        return await pair(deps, args);
      case "lights":
        return await lights(deps, args.human);
      case "set":
        return await setLight(deps, args);
      case "command":
        return await runSpokenCommand(deps, args);
      case "signal":
        return await signalLamps(deps, args);
      default: {
        const exhaustive: never = args.command;
        return fail(deps, args.human, 2, "usage", `unknown command: ${exhaustive}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "unexpected failure";
    return fail(deps, argv.includes("--human"), 1, "runtime", message);
  }
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    human: false,
    help: false,
    schema: false,
    command: null,
    bridge: null,
    timeoutSec: 300,
    lightId: null,
    on: null,
    brightness: null,
    signal: {},
    words: [],
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--human" || arg === "--humanize") {
      parsed.human = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      continue;
    }
    if (arg === "--schema") {
      parsed.schema = true;
      continue;
    }
    if (arg === "--bridge") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error("--bridge needs a host");
      parsed.bridge = value;
      i += 1;
      continue;
    }
    if (arg === "--timeout") {
      const value = argv[i + 1];
      if (value === undefined || !/^[0-9]{1,3}$/.test(value)) {
        throw new Error("--timeout needs a whole number of seconds");
      }
      parsed.timeoutSec = Number(value);
      if (parsed.timeoutSec < 1) throw new Error("--timeout needs a whole number of seconds");
      i += 1;
      continue;
    }
    if (arg === "--on") {
      parsed.on = true;
      continue;
    }
    if (arg === "--off") {
      parsed.on = false;
      continue;
    }
    if (arg === "--brightness") {
      const value = argv[i + 1];
      if (value === undefined || !/^[0-9]{1,3}$/.test(value)) {
        throw new Error("--brightness needs a number from 0 to 100");
      }
      const brightness = Number(value);
      if (brightness > 100) throw new Error("--brightness needs a number from 0 to 100");
      parsed.brightness = brightness;
      i += 1;
      continue;
    }
    if (arg === "--color") {
      parsed.signal.color = oneOf(SIGNAL_COLORS, arg, argv[i + 1]);
      i += 1;
      continue;
    }
    if (arg === "--style") {
      parsed.signal.style = oneOf(SIGNAL_STYLES, arg, argv[i + 1]);
      i += 1;
      continue;
    }
    if (arg === "--pulses") {
      const pulses = Number(argv[i + 1]);
      if (!Number.isInteger(pulses) || pulses < 1 || pulses > MAX_PULSES) throw new Error(`--pulses needs a number from 1 to ${MAX_PULSES}`);
      parsed.signal.pulses = pulses;
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`unknown flag: ${arg}`);
    positional.push(arg);
  }
  parsed.command = positional[0] ?? null;
  parsed.lightId = positional[1] ?? null;
  parsed.words = positional.slice(1);
  return parsed;
}

function oneOf<T extends string>(values: readonly T[], flag: string, given: string | undefined): T {
  const value = values.find((candidate) => candidate === given);
  if (value === undefined) throw new Error(`${flag} needs one of ${values.join(", ")}`);
  return value;
}

function isCommand(value: string): value is CommandName {
  return (COMMANDS as readonly string[]).includes(value);
}

async function discover(deps: CliDeps, human: boolean): Promise<number> {
  const sightings = await deps.locateBridges();
  if (sightings.length === 0) {
    return fail(deps, human, 1, "no_bridge", "no Hue bridge answered on the local network");
  }
  for (const sighting of sightings) {
    const confirmed = await confirmBridge(deps, sighting.host, sighting.bridgeId);
    emit(deps, human, {
      _schema: schemaRef("better-hue-lights.cli.bridge"),
      kind: "bridge",
      name: confirmed.name,
      host: sighting.host,
      bridgeId: confirmed.bridgeid.toUpperCase(),
      modelId: confirmed.modelid,
    });
  }
  return 0;
}

async function pair(deps: CliDeps, args: ParsedArgs): Promise<number> {
  const target = await resolveTarget(deps, args.bridge);
  const config = await confirmBridge(deps, target.host, target.bridgeId);
  const bridgeId = config.bridgeid.toUpperCase();
  const deadline = deps.now() + args.timeoutSec * 1000;
  let announced = false;

  while (deps.now() <= deadline) {
    const response = await deps.request({
      method: "POST",
      host: target.host,
      path: "/api",
      bridgeId,
      body: JSON.stringify({
        devicetype: deviceType(deps.hostname),
        generateclientkey: true,
      }),
    });
    const result = parsePairResponse(response.body);
    switch (result.kind) {
      case "paired": {
        await deps.writeCredentials(
          serializeCredentials({
            bridgeHost: target.host,
            bridgeId,
            applicationKey: result.applicationKey,
            clientKey: result.clientKey,
          }),
        );
        emit(deps, args.human, {
          _schema: schemaRef("better-hue-lights.cli.paired"),
          kind: "paired",
          host: target.host,
          bridgeId,
          credentialsPath: credentialsPath(deps.configDir),
        });
        return 0;
      }
      case "link_button_not_pressed": {
        if (!announced) {
          emit(deps, args.human, {
            _schema: schemaRef("better-hue-lights.cli.pair_waiting"),
            kind: "pair_waiting",
            host: target.host,
            bridgeId,
            message: "Press the round link button on the Hue bridge.",
          });
          announced = true;
        }
        await deps.sleep(1000);
        break;
      }
      case "rejected":
        return fail(deps, args.human, 1, "pair_rejected", result.description);
      default: {
        const exhaustive: never = result;
        return fail(deps, args.human, 1, "pair_rejected", String(exhaustive));
      }
    }
  }
  return fail(deps, args.human, 1, "pair_timeout", "link button was not pressed before the timeout");
}

async function lights(deps: CliDeps, human: boolean): Promise<number> {
  const credentials = loadCredentials(deps);
  if (credentials === null) {
    return fail(deps, human, 1, "not_paired", "pair with the bridge before listing lights");
  }
  const response = await deps.request({
    method: "GET",
    host: credentials.bridgeHost,
    path: "/clip/v2/resource/light",
    bridgeId: credentials.bridgeId,
    applicationKey: credentials.applicationKey,
  });
  const listed = parseLightList(response.body);
  for (const light of listed) {
    emit(deps, human, {
      _schema: schemaRef("better-hue-lights.cli.light"),
      kind: "light",
      id: light.id,
      name: light.name,
      on: light.on,
      brightness: light.brightness,
    });
  }
  return 0;
}

async function runSpokenCommand(deps: CliDeps, args: ParsedArgs): Promise<number> {
  const text = args.words.join(" ").trim();
  if (text.length === 0) return fail(deps, args.human, 2, "usage", "command needs the words you said or typed");
  if (deps.executeText === undefined) {
    return fail(deps, args.human, 1, "not_paired", "pair with the bridge before running a lighting command");
  }
  const result = await deps.executeText(text);
  if (args.human) deps.stdout(JSON.stringify(result));
  else {
    deps.stdout(
      JSON.stringify({
        _schema: schemaRef("better-hue-lights.cli.command_result"),
        kind: "command_result",
        result,
      }),
    );
  }
  // Without a web server the effect runs in this process, so it would end with it and leave the lamps at its last step.
  await deps.finishEffect?.();
  return 0;
}

async function signalLamps(deps: CliDeps, args: ParsedArgs): Promise<number> {
  const target = args.words.join(" ").trim();
  if (target.length === 0) return fail(deps, args.human, 2, "usage", "signal needs a light, a room or a zone");
  if (deps.signal === undefined) return fail(deps, args.human, 1, "not_paired", "pair with the bridge before signaling with a lamp");
  const signalled = await deps.signal({ target, ...args.signal });
  emit(deps, args.human, { _schema: schemaRef("better-hue-lights.cli.signal"), kind: "signal", ...signalled });
  return 0;
}

async function setLight(deps: CliDeps, args: ParsedArgs): Promise<number> {
  if (args.lightId === null) {
    return fail(deps, args.human, 2, "usage", "set needs a light id");
  }
  if (args.on === null && args.brightness === null) {
    return fail(deps, args.human, 2, "usage", "set needs --on, --off, or --brightness");
  }
  const credentials = loadCredentials(deps);
  if (credentials === null) {
    return fail(deps, args.human, 1, "not_paired", "pair with the bridge before changing a light");
  }
  const body: { on?: { on: boolean }; dimming?: { brightness: number } } = {};
  if (args.on !== null) body.on = { on: args.on };
  if (args.brightness !== null) body.dimming = { brightness: args.brightness };
  const response = await deps.request({
    method: "PUT",
    host: credentials.bridgeHost,
    path: `/clip/v2/resource/light/${args.lightId}`,
    bridgeId: credentials.bridgeId,
    applicationKey: credentials.applicationKey,
    body: JSON.stringify(body),
  });
  if (response.status < 200 || response.status >= 300) {
    return fail(deps, args.human, 1, "bridge_error", `bridge returned HTTP ${response.status}`);
  }
  emit(deps, args.human, {
    _schema: schemaRef("better-hue-lights.cli.light_set"),
    kind: "light_set",
    id: args.lightId,
    on: args.on,
    brightness: args.brightness,
    warnings: clipWarnings(response.body),
  });
  return 0;
}

async function resolveTarget(
  deps: CliDeps,
  bridge: string | null,
): Promise<{ host: string; bridgeId: string | undefined }> {
  if (bridge !== null) return { host: bridge, bridgeId: undefined };
  const sightings = await deps.locateBridges();
  const only = sightings[0];
  if (only === undefined) {
    throw new Error("no Hue bridge answered on the local network");
  }
  if (sightings.length > 1) {
    throw new Error("more than one Hue bridge answered; pass --bridge");
  }
  return { host: only.host, bridgeId: only.bridgeId };
}

async function confirmBridge(deps: CliDeps, host: string, bridgeId: string | undefined) {
  const call = {
    method: "GET" as const,
    host,
    path: "/api/config",
    ...(bridgeId === undefined ? {} : { bridgeId }),
  };
  const response = await deps.request(call);
  const parsed: unknown = JSON.parse(response.body);
  return bridgeConfigSchema.parse(parsed);
}

function loadCredentials(deps: CliDeps) {
  const text = deps.readCredentials();
  if (text === null) return null;
  return parseCredentials(text);
}

function emitHelp(deps: CliDeps, human: boolean, command: string | null): void {
  const topic = command ?? "better-hue-lights";
  if (human) {
    deps.stdout("better-hue-lights controls a Philips Hue bridge on the local network.");
    deps.stdout(`Usage: better-hue-lights [--human] [--schema] <${COMMANDS.join("|")}> [options]`);
    deps.stdout("discover                 find bridges with mDNS");
    deps.stdout("pair [--bridge HOST]     wait for the link button, store the key, then exit 0");
    deps.stdout("lights                   list lights");
    deps.stdout("set ID [--on|--off] [--brightness 0-100]");
    deps.stdout("command WORDS            run a spoken or typed room, scene, or animation instruction; an effect runs until it ends or you press Ctrl-C, or in the web server when that is up");
    deps.stdout(`signal TARGET [--color ${SIGNAL_COLORS.join("|")}] [--pulses 1-${MAX_PULSES}] [--style ${SIGNAL_STYLES.join("|")}]`);
    deps.stdout("                         blink a light or a room, then put it back exactly as it was");
    deps.stdout("Default output is JSON Lines. Pass --human for prose.");
    return;
  }
  emit(deps, false, {
    _schema: schemaRef("better-hue-lights.cli.help"),
    kind: "help",
    command: topic,
    summary: "Control a Philips Hue bridge on the local network.",
    usage: `better-hue-lights [--human] <${COMMANDS.join("|")}>`,
  });
  emit(deps, false, {
    _schema: schemaRef("better-hue-lights.cli.help_schema"),
    kind: "help_schema",
    command: topic,
    output: outputSchemaFor(command),
    errors: ["better-hue-lights.cli.error"],
  });
}

function outputSchemaFor(command: string | null): string {
  switch (command) {
    case "discover":
      return "better-hue-lights.cli.bridge";
    case "pair":
      return "better-hue-lights.cli.paired";
    case "lights":
      return "better-hue-lights.cli.light";
    case "set":
      return "better-hue-lights.cli.light_set";
    case "command":
      return "better-hue-lights.cli.command_result";
    case "signal":
      return "better-hue-lights.cli.signal";
    default:
      return "better-hue-lights.cli.help";
  }
}

function emitSchema(deps: CliDeps, human: boolean): void {
  const dir = join(import.meta.dir, "..", "schemas");
  const names = [
    "better-hue-lights.cli.help.schema.json",
    "better-hue-lights.cli.help-schema.schema.json",
    "better-hue-lights.cli.bridge.schema.json",
    "better-hue-lights.cli.pair-waiting.schema.json",
    "better-hue-lights.cli.paired.schema.json",
    "better-hue-lights.cli.light.schema.json",
    "better-hue-lights.cli.light-set.schema.json",
    "better-hue-lights.cli.command-result.schema.json",
    "better-hue-lights.cli.signal.schema.json",
    "better-hue-lights.cli.error.schema.json",
  ];
  for (const name of names) {
    const text = readFileSync(join(dir, name), "utf8").trim();
    if (human) {
      deps.stdout(text);
    } else {
      deps.stdout(JSON.stringify({ _schema: schemaRef("better-hue-lights.cli.schema_document"), kind: "schema", document: JSON.parse(text) as unknown }));
    }
  }
}

function emit(deps: CliDeps, human: boolean, message: CliMessage): void {
  if (!human) {
    deps.stdout(JSON.stringify(message));
    return;
  }
  deps.stdout(humanLine(message));
}

function humanLine(message: CliMessage): string {
  switch (message.kind) {
    case "help":
      return message.summary;
    case "help_schema":
      return `${message.command} -> ${message.output}`;
    case "bridge":
      return `${message.name}  ${message.bridgeId}  ${message.host}  ${message.modelId}`;
    case "pair_waiting":
      return message.message;
    case "paired":
      return `Paired with ${message.bridgeId}. Key stored in ${message.credentialsPath}.`;
    case "light":
      return `${message.name}  ${message.on ? "on" : "off"}  ${message.brightness ?? "-"}%  ${message.id}`;
    case "light_set":
      return withWarnings(`Updated ${message.id}`, message.warnings);
    case "signal": {
      const count = `${message.lamps.length} ${message.lamps.length === 1 ? "lamp" : "lamps"}`;
      const line = message.status === "done" ? `Signaled ${message.target}, ${count}` : `The signal on ${message.target} ended early, because something else needed its lamps`;
      return withWarnings(line, message.warnings);
    }
    case "error":
      return message.message;
    default: {
      const exhaustive: never = message;
      return String(exhaustive);
    }
  }
}

function withWarnings(line: string, warnings: readonly string[]): string {
  return [line, ...warnings.map((warning) => `Warning: ${warning}`)].join(". ");
}

function fail(deps: CliDeps, human: boolean, code: number, errorCode: string, message: string): number {
  const error: ErrorMessage = {
    _schema: schemaRef("better-hue-lights.cli.error"),
    kind: "error",
    code: errorCode,
    message,
  };
  if (human) deps.stderr(message);
  else deps.stderr(JSON.stringify(error));
  return code;
}

/** Everything on disk is kept in `configDir`: the keys that `session` opens the bridge with, and the Spaces. */
export function productionDeps(
  session: () => HueSession = () => openSession(credentialsPath(configDir)),
  configDir = defaultConfigDir(),
): CliDeps {
  const path = credentialsPath(configDir);
  const lamps = openLamps(configDir);
  const control = openControl(session, lamps, configDir);
  /** A signal only ends what moves the lamps. The command is still waiting for that, so it reports the end and exits by itself. */
  const endMotionOnSignal = (): void => {
    shutDownOn(["SIGINT", "SIGTERM", "SIGHUP"], lampStops(lamps), { setTimer: () => () => undefined, exit: () => undefined, log: () => undefined });
  };
  return {
    stdout: (line) => {
      process.stdout.write(`${line}\n`);
    },
    stderr: (line) => {
      process.stderr.write(`${line}\n`);
    },
    configDir,
    hostname: osHostname(),
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
    locateBridges,
    request: hueRequest,
    readCredentials: () => {
      if (!existsSync(path)) return null;
      return readFileSync(path, "utf8");
    },
    writeCredentials: (text) => writePrivateFile(path, text),
    executeText: control.run,
    signal: (request) => {
      endMotionOnSignal();
      return control.signal(request);
    },
    finishEffect: () => {
      endMotionOnSignal();
      return lamps.effects.finish();
    },
  };
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2), productionDeps());
  process.exit(code);
}
