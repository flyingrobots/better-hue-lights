import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

describe("better-hue-lights MCP server", () => {
  test("lists every tool, and says when no bridge is paired", async () => {
    const configHome = mkdtempSync(join(tmpdir(), "better-hue-lights-mcp-"));
    const client = new Client({ name: "better-hue-lights-test", version: "0.0.0" });
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["src/mcp.ts"],
      cwd: join(import.meta.dir, ".."),
      env: { ...process.env, XDG_CONFIG_HOME: configHome },
      stderr: "pipe",
    });
    await client.connect(transport);
    try {
      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name).sort();
      expect(names).toEqual([
        "animate_room",
        "apply_space",
        "house_snapshot",
        "list_spaces",
        "recall_scene",
        "run_command",
        "set_room",
        "signal_lamp",
        "start_pattern",
        "stop_animation",
        "stop_pattern",
      ]);
      const snapshot = await client.callTool({ name: "house_snapshot", arguments: {} });
      expect(snapshot.isError).toBe(true);
      const text = snapshot.content.find((block) => block.type === "text");
      expect(text?.type === "text" ? text.text : "").toMatch(/not paired/i);
    } finally {
      await client.close();
    }
  });
});
