import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Client, type CallToolResult } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createControlRig } from "./support/controls.ts";
import { draftOf, EMBERS, STROBE } from "./support/recipes.ts";

/** The MCP server as a program of its own. `serverUrl` is where it looks for the web server. */
async function connect(serverUrl = process.env.BETTER_HUE_LIGHTS_URL ?? ""): Promise<{ client: Client; transport: StdioClientTransport }> {
  const client = new Client({ name: "better-hue-lights-test", version: "0.0.0" });
  const transport = new StdioClientTransport({ command: "bun", args: [join(import.meta.dir, "support", "effect-mcp.ts")], env: { ...getDefaultEnvironment(), BETTER_HUE_LIGHTS_URL: serverUrl }, stderr: "pipe" });
  await client.connect(transport);
  return { client, transport };
}

/** Starts an effect through MCP, ends the connection with `leave` during the second step, and returns every brightness the lamp was sent. */
async function lampAfter(leave: (client: Client, pid: number) => unknown): Promise<string[]> {
  const { client, transport } = await connect();
  let seen = "";
  const running = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  transport.stderr!.on("data", (chunk) => {
    seen += String(chunk);
    if (seen.includes("lamp 82")) running.resolve();
  });
  transport.stderr!.on("end", () => ended.resolve());
  await client.callTool({ name: "animate_room", arguments: { room: "Kitchen", animation: "breathe" } });
  await running.promise;
  await leave(client, transport.pid!);
  await ended.promise;
  await client.close();
  return seen.split("\n").filter((line) => line.startsWith("lamp "));
}

// Oracle: the lamp was at 70 before, and the last thing it is sent is 70.
describe("an effect that an agent started", () => {
  test.concurrent("puts its lamps back when the agent disconnects", async () => {
    expect(await lampAfter((client) => client.close())).toEqual(["lamp 28", "lamp 82", "lamp 70"]);
  });

  test.concurrent.each(["SIGTERM", "SIGINT", "SIGHUP"] as const)("puts its lamps back on %s", async (signal) => {
    expect(await lampAfter((_, pid) => process.kill(pid, signal))).toEqual(["lamp 28", "lamp 82", "lamp 70"]);
  });
});

test.concurrent("signal_lamp blinks the lamp and answers when it is back", async () => {
  const { client, transport } = await connect();
  let seen = "";
  transport.stderr!.on("data", (chunk) => (seen += String(chunk)));
  const result = await client.callTool({ name: "signal_lamp", arguments: { target: "counter", pulses: 1 } });
  await client.close();
  expect(textOf(result)).toEqual({ target: "Counter", lamps: ["Counter"], status: "done", warnings: [] });
  expect(seen).toBe("lamp 80\nlamp 10\nlamp 70\n");
});

describe("with a web server running", () => {
  /** The real API on a stand-in house, on a free port of this machine. */
  function serve() {
    const rig = createControlRig("server");
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => rig.fetch(request.url, { method: request.method, ...(request.method === "GET" ? {} : { body: await request.text() }) }) });
    return { rig, server, url: String(server.url) };
  }

  // Oracle: the lamp of the MCP server's own session is never sent anything, and the server's page can stop what runs.
  test.concurrent("an agent's effect and pattern run there", async () => {
    const { rig, server, url } = serve();
    const { client, transport } = await connect(url);
    let own = "";
    transport.stderr!.on("data", (chunk) => (own += String(chunk)));
    expect(textOf(await client.callTool({ name: "animate_room", arguments: { room: "kitchen", animation: "ember" } }))).toEqual({ room: "Kitchen", animation: "ember", status: "started" });
    expect(rig.owner.effects.status()?.room).toBe("Kitchen");
    expect(textOf(await client.callTool({ name: "start_pattern", arguments: { room: "living room", shader: "wave" } }))).toMatchObject({ stage: "Living room", speed: 1, intensity: 1 });
    expect([rig.owner.effects.status(), rig.owner.spatial.status()?.stage]).toEqual([null, "Living room"]);
    expect(textOf(await client.callTool({ name: "stop_pattern", arguments: {} }))).toEqual({ status: "stopped", warnings: [] });
    expect(rig.owner.spatial.status()).toBeNull();
    await client.close();
    await server.stop(true);
    expect(own).toBe("");
  });

  test.concurrent("its spaces can be listed and applied", async () => {
    const { rig, server, url } = serve();
    const { client } = await connect(url);
    expect(textOf(await client.callTool({ name: "list_spaces", arguments: {} }))).toMatchObject([{ title: "All off" }, { title: "Evening" }]);
    expect(textOf(await client.callTool({ name: "apply_space", arguments: { space: "evening" } }))).toEqual({ space: "Evening", warnings: [] });
    await client.close();
    await server.stop(true);
    expect(rig.lamps["lamp-d"]).toMatchObject({ on: true, brightness: 30 });
  });

  test.concurrent("an agent can fade a room and a scene over minutes, and is told when that is too long", async () => {
    const { rig, server, url } = serve();
    const { client } = await connect(url);
    const call = async (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
    expect(textOf(await call("set_room", { room: "Kitchen", brightness: 20, durationSec: 1800 }))).toEqual({ room: "Kitchen", on: true, brightness: 20, warnings: [] });
    expect(textOf(await call("recall_scene", { scene: "Relax", room: "Living room", durationSec: 2.5 }))).toEqual({ scene: "Relax", room: "Living room", warnings: [] });
    const refused = [await call("set_room", { room: "Kitchen", on: false, durationSec: 6001 }), await call("recall_scene", { scene: "Relax", room: "Living room", durationSec: -1 })];
    await client.close();
    await server.stop(true);
    expect(refused.map((result) => result.isError)).toEqual([true, true]);
    expect(rig.writes.map((write) => write.body)).toEqual([
      { dynamics: { duration: 1_800_000 }, on: { on: true }, dimming: { brightness: 20 } },
      { recall: { action: "active", duration: 2_500 } },
    ]);
  });

  test.concurrent("an agent can show a recipe, save it, start it by its name, and delete it", async () => {
    const { rig, server, url } = serve();
    const { client } = await connect(url);
    const call = async (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const previewed = textOf(await call("preview_pattern", draftOf(EMBERS)));
    const recipe = rig.shown[0]!;
    expect([previewed, recipe, rig.log]).toEqual([{ recipe, pages: 2 }, { ...EMBERS, id: expect.any(String) }, []]);
    expect(textOf(await call("save_pattern", { ...recipe }))).toEqual(recipe);
    expect(textOf(await call("list_patterns"))).toEqual({ builtIn: ["wave", "plasma", "storm", "aurora_spatial"], saved: [recipe] });
    expect(textOf(await call("start_pattern", { room: "kitchen", shader: "slow embers" }))).toMatchObject({ stage: "Kitchen", shader: recipe });
    expect(textOf(await call("delete_pattern", { id: recipe.id }))).toEqual(recipe);
    expect(textOf(await call("list_patterns"))).toMatchObject({ saved: [] });
    const refused = await call("preview_pattern", STROBE);
    expect([refused.isError, JSON.stringify(refused.content)]).toEqual([true, expect.stringContaining("“Strobe” flashes")]);
    await client.close();
    await server.stop(true);
  });

  test.concurrent("an effect goes on when its agent leaves", async () => {
    const { rig, server, url } = serve();
    const { client } = await connect(url);
    await client.callTool({ name: "animate_room", arguments: { room: "Kitchen", animation: "ember" } });
    await client.close();
    await server.stop(true);
    expect(rig.owner.effects.status()?.room).toBe("Kitchen");
  });
});

test.concurrent.each([
  ["set_room", { room: "Kitchen", on: false }],
  ["run_command", { text: "turn the kitchen off" }],
])("%s tells the agent what the bridge warned about", async (name, args) => {
  const { client } = await connect();
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  expect(textOf(result)).toEqual({ room: "Kitchen", on: false, brightness: null, warnings: ["Counter may not have followed"] });
});

function textOf({ content: [block] }: CallToolResult): unknown {
  if (block?.type !== "text") throw new Error("the answer has no text");
  return JSON.parse(block.text);
}
