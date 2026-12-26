import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { ANIMATIONS } from "./command.ts";
import {
  endAnimation,
  executeCommand,
  recallScene,
  setRoom,
  startAnimation,
  stopAnimation,
} from "./control.ts";
import { openSession, type HueSession } from "./hue-session.ts";
import { resolveRoom } from "./house.ts";
import { shutDownOn } from "./shutdown.ts";

/** Serves one agent over standard input and output until it leaves. */
export function serveHue(open: () => HueSession = openSession): void {
  void serveStdio(() => createHueServer(open));
  const end = shutDownOn(["SIGTERM", "SIGINT", "SIGHUP"], [endAnimation]);
  // An agent leaves by closing standard input, and its client kills this process a few seconds later.
  process.stdin.once("end", end);
}

function createHueServer(open: () => HueSession): McpServer {
  const server = new McpServer({ name: "better-hue-lights", version: "0.1.0" });

  server.registerTool(
    "house_snapshot",
    {
      description: "List rooms, zones, lights, and scenes on the paired Hue bridge. Zones are in rooms, with kind \"zone\".",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => textResult(await withSession(open, (session) => session.snapshot())),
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
    async ({ room, on, brightness }) =>
      textResult(
        await withSession(open, async (session) => {
          const house = await session.snapshot();
          return setRoom(session, house, room, on, brightness);
        }),
      ),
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
    async ({ scene, room }) =>
      textResult(
        await withSession(open, async (session) => {
          const house = await session.snapshot();
          return recallScene(session, house, scene, room);
        }),
      ),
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
    async ({ room, animation }) =>
      textResult(
        await withSession(open, async (session) => {
          const house = await session.snapshot();
          resolveRoom(room, house);
          return startAnimation(session, house, room, animation);
        }),
      ),
  );

  server.registerTool(
    "stop_animation",
    {
      description: "Stop the running room animation and restore the previous light state.",
      inputSchema: z.object({}),
    },
    async () => textResult(stopAnimation()),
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
    async ({ text }) => textResult(await withSession(open, (session) => executeCommand(session, text))),
  );

  return server;
}

async function withSession<T>(open: () => HueSession, fn: (session: HueSession) => Promise<T> | T): Promise<T> {
  return fn(open());
}

function textResult(value: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}
