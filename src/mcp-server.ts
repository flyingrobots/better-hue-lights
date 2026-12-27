import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { ANIMATIONS } from "./command.ts";
import { openControl } from "./control-host.ts";
import { patternSchema, type HueControl } from "./hue-control.ts";
import { openSession, type HueSession } from "./hue-session.ts";
import { openLamps } from "./lamp-host.ts";
import type { LampOwner } from "./lamp-owner.ts";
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
      description: "Turn a room or zone on or off, or set its brightness from 0 to 100.",
      inputSchema: z.object({
        room: z.string().describe("Room or zone name, such as Kitchen"),
        on: z.boolean().optional(),
        brightness: z.number().min(0).max(100).optional(),
      }),
    },
    async ({ room, on, brightness }) => textResult(await control.setRoom(room, on, brightness)),
  );

  server.registerTool(
    "recall_scene",
    {
      description: "Recall a scene. Prefer scenes that belong to the named room or zone.",
      inputSchema: z.object({
        scene: z.string(),
        room: z.string(),
      }),
    },
    async ({ scene, room }) => textResult(await control.recallScene(scene, room)),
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
      description: `Move a light pattern across the lamps of a room, a zone or an entertainment area. Patterns: ${SPATIAL_SHADERS.join(", ")}. It returns immediately and runs until stop_pattern, which restores the previous light state.`,
      inputSchema: z.object({
        room: z.string().describe("Room, zone or entertainment area name"),
        shader: patternSchema.shape.shader,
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
        "Run one spoken or typed lighting instruction, such as 'turn the kitchen off', 'play Relax in the living room', or 'animate the kitchen with breathe'.",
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
