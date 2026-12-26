import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

async function connect(): Promise<{ client: Client; transport: StdioClientTransport }> {
  const client = new Client({ name: "better-hue-lights-test", version: "0.0.0" });
  const transport = new StdioClientTransport({ command: "bun", args: [join(import.meta.dir, "support", "effect-mcp.ts")], stderr: "pipe" });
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

test.concurrent.each([
  ["set_room", { room: "Kitchen", on: false }],
  ["run_command", { text: "turn the kitchen off" }],
])("%s tells the agent what the bridge warned about", async (name, args) => {
  const { client } = await connect();
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  const [block] = result.content;
  expect(JSON.parse(block?.type === "text" ? block.text : "")).toEqual({ room: "Kitchen", on: false, brightness: null, warnings: ["Counter may not have followed"] });
});
