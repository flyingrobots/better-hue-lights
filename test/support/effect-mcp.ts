import { serveHue } from "../../src/mcp-server.ts";
import { oneLampSession } from "./one-lamp.ts";

// The real MCP server, with one lamp in place of the bridge. Standard output carries the protocol, so the lamp reports on standard error.
serveHue(() => oneLampSession((brightness) => process.stderr.write(`lamp ${brightness}\n`)));
