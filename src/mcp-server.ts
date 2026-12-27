import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { ANIMATIONS } from "./command.ts";
import { openControl } from "./control-host.ts";
import { fadeSecondsSchema } from "./fade.ts";
import { patternSchema, type HueControl } from "./hue-control.ts";
import { openSession, type HueSession } from "./hue-session.ts";
import { openLamps } from "./lamp-host.ts";
import type { LampOwner } from "./lamp-owner.ts";
import { recipeDraftSchema } from "./recipe-schema.ts";
import { lampStops, shutDownOn } from "./shutdown.ts";
import { signalSchema } from "./signal.ts";
import { SPATIAL_SHADERS } from "./spatial-shaders.ts";

/** Serves one agent over standard input and output until it leaves. */
export function serveHue(open: () => HueSession = openSession, lamps: LampOwner = openLamps()): void {
  void serveStdio(() => createHueServer(openControl(open, lamps)));
  const end = shutDownOn(["SIGTERM", "SIGINT", "SIGHUP"], lampStops(lamps));
  // An agent leaves by closing standard input, and its client kills this process a few seconds later.
  process.stdin.once("end", end);
}

const durationSec = fadeSecondsSchema
  .optional()
  .describe("Fade over this many seconds, up to 6000, such as 1800 for half an hour. Leave it out to change at once.");
const FADES = "With durationSec the bridge fades there by itself. The tool answers at once, and a later change to the same lamps ends the fade.";

function toMs(seconds: number | undefined): number | undefined {
  return seconds === undefined ? undefined : Math.round(seconds * 1_000);
}

function createHueServer(control: HueControl): McpServer {
  const server = new McpServer({ name: "better-hue-lights", version: "0.1.0" });

  server.registerTool(
    "house_snapshot",
    {
      description: "List rooms, zones, lights, and scenes on the paired Hue bridge, and what is running. Zones are in rooms, with kind \"zone\".",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => textResult(await control.house()),
  );

  server.registerTool(
    "set_room",
    {
      description: `Turn a room or zone on or off, or set its brightness from 0 to 100. ${FADES}`,
      inputSchema: z.object({
        room: z.string().describe("Room or zone name, such as Kitchen"),
        on: z.boolean().optional(),
        brightness: z.number().min(0).max(100).optional(),
        durationSec,
      }),
    },
    async ({ room, on, brightness, durationSec }) => textResult(await control.setRoom(room, on, brightness, toMs(durationSec))),
  );

  server.registerTool(
    "recall_scene",
    {
      description: `Recall a scene. Prefer scenes that belong to the named room or zone. ${FADES}`,
      inputSchema: z.object({
        scene: z.string(),
        room: z.string(),
        durationSec,
      }),
    },
    async ({ scene, room, durationSec }) => textResult(await control.recallScene(scene, room, toMs(durationSec))),
  );

  server.registerTool(
    "animate_room",
    {
      description: `Start an animation in a room or zone. Names: ${ANIMATIONS.join(", ")}. Returns immediately; call stop_animation to end it early. The previous light state is restored when the animation finishes.`,
      inputSchema: z.object({
        room: z.string(),
        animation: z.enum(ANIMATIONS),
      }),
    },
    async ({ room, animation }) => textResult(await control.startEffect(room, animation)),
  );

  server.registerTool(
    "stop_animation",
    {
      description: "Stop the running room animation and restore the previous light state.",
      inputSchema: z.object({}),
    },
    async () => textResult(await control.stopEffect()),
  );

  server.registerTool(
    "list_spaces",
    {
      description: "List the spaces: saved states of the whole house, such as All off. Each has an id, a title, and what it does.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => textResult(await control.spaces()),
  );

  server.registerTool(
    "apply_space",
    {
      description: "Set the whole house to a space. This changes every room the space covers and ends what is running, so use it only when the person asked for it.",
      inputSchema: z.object({ space: z.string().describe("Title or id from list_spaces") }),
    },
    async ({ space }) => textResult(await control.applySpace(space)),
  );

  server.registerTool(
    "start_pattern",
    {
      description: `Move a light pattern across the lamps of a room, a zone or an entertainment area. The built-in patterns are ${SPATIAL_SHADERS.join(", ")}; list_patterns has the saved ones. It returns immediately and runs until stop_pattern, which restores the previous light state.`,
      inputSchema: z.object({
        room: z.string().describe("Room, zone or entertainment area name"),
        shader: z.string().trim().min(1).max(64).describe("A built-in pattern, or the name or id of a saved one"),
        speed: patternSchema.shape.speed,
        intensity: patternSchema.shape.intensity.describe("From 0, which is black, to 1"),
      }),
    },
    async ({ room, ...settings }) => textResult(await control.startPattern({ stage: room, ...settings })),
  );

  server.registerTool(
    "stop_pattern",
    {
      description: "Stop the running light pattern and restore the previous light state.",
      inputSchema: z.object({}),
    },
    async () => textResult(await control.stopPattern()),
  );

  server.registerTool(
    "preview_pattern",
    {
      description:
        "Show a new light pattern on the Floorplan of every open page, without changing a lamp. Use it first when a person describes a pattern in words. For \"slow embers drifting toward the window\" with the window at the back: a dim warm base, and one embers layer with angleDeg 270, rate 0.4 and size 0.4. The person can then start or save it from the page. A pattern that could flash more than three times in a second is refused, and the error says what to change. In the answer, pages is how many open pages show it; when it is 0, ask the person to open the page and send it again. To change the pattern, send it again with the id from the answer.",
      inputSchema: recipeDraftSchema,
    },
    async (draft) => textResult(await control.previewPattern(draft)),
  );

  server.registerTool(
    "save_pattern",
    {
      description: "Save a light pattern, so that the page lists it and start_pattern can start it by name. It takes what preview_pattern takes and changes no lamp. Save only what the person asked to keep. With the id of a saved pattern it replaces that one.",
      inputSchema: recipeDraftSchema,
    },
    async (draft) => textResult(await control.savePattern(draft)),
  );

  server.registerTool(
    "list_patterns",
    {
      description: "List the light patterns: the names of the built-in ones, and every saved one in full, with its id.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => textResult({ builtIn: SPATIAL_SHADERS, saved: await control.patterns() }),
  );

  server.registerTool(
    "delete_pattern",
    {
      description: "Delete a saved light pattern for good, and answer with what it was. Where it is running it goes on until it is stopped. Use it only when the person asked for it.",
      inputSchema: z.object({ id: z.string().min(1).describe("The id from list_patterns, not the name") }),
      annotations: { destructiveHint: true },
    },
    async ({ id }) => textResult(await control.deletePattern(id)),
  );

  server.registerTool(
    "signal_lamp",
    {
      description:
        "Blink a lamp or a room to tell the person something, such as amber when a build waits for them, green when it passed, or red when it failed. The lamps then go back to exactly how they were, and the tool answers after a few seconds. It is refused while an animation or a pattern uses the lamps, and it ends early when somebody changes them.",
      inputSchema: z.object({
        target: signalSchema.shape.target.describe("Light, room or zone, by name or id. One lamp disturbs less than a room."),
        color: signalSchema.shape.color.describe("A name, or CIE xy"),
        pulses: signalSchema.shape.pulses,
        style: signalSchema.shape.style.describe("breathe is slow and soft, pulse is quicker"),
      }),
    },
    async (request) => textResult(await control.signal(request)),
  );

  server.registerTool(
    "run_command",
    {
      description:
        "Run one spoken or typed lighting instruction, such as 'turn the kitchen off', 'play Relax in the living room', 'fade the bedroom to Relax over 30 minutes', or 'animate the kitchen with breathe'.",
      inputSchema: z.object({
        text: z.string().describe("The words the person said or typed"),
      }),
    },
    async ({ text }) => textResult(await control.run(text)),
  );

  return server;
}

function textResult(value: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}
