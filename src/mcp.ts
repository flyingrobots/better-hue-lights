#!/usr/bin/env bun
import { serveHue } from "./mcp-server.ts";

serveHue();
console.error("better-hue-lights MCP server running on stdio");
