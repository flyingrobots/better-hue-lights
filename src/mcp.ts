#!/usr/bin/env bun
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createHueServer } from "./mcp-server.ts";

void serveStdio(() => createHueServer());
console.error("better-hue-lights MCP server running on stdio");
