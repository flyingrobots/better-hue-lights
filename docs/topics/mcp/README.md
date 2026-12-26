---
title: MCP server
summary: Connect an AI agent to your lights, and know what each tool can change.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# MCP server

The MCP server lets an AI agent read your house and change its lights. It runs on your machine over standard input and output, so it opens no port, and it uses the key from [pairing](../bridge/README.md).

## Connect an agent

Pair first. Then add the server to your agent's MCP settings. Most clients take this shape:

```json
{
  "mcpServers": {
    "better-hue-lights": {
      "command": "bun",
      "args": ["/path/to/better-hue-lights/src/mcp.ts"]
    }
  }
}
```

_Listing 1. Illustrative. Put the full path of your checkout in `args`, and check your client's own documentation for where the file is._

Restart the agent or reload its servers, then ask it which rooms you have. It should call `house_snapshot`.

## Tools

> [!CAUTION]
> Every tool except `house_snapshot` changes real lights at once. If your client can ask before a tool runs, leave that on until you trust the agent.

A room or a zone is given by its name or its ID.

| Tool | Input | What it does |
| --- | --- | --- |
| `house_snapshot` | None | Reads rooms, zones, lights and scenes. Marked read-only |
| `set_room` | `room`, `on?`, `brightness?` (0 to 100) | Sets a room. A brightness turns it on |
| `recall_scene` | `scene`, `room` | Plays one of that room's scenes |
| `animate_room` | `room`, `animation` | Starts `breathe`, `chase`, `ember`, `tide` or `aurora` |
| `stop_animation` | None | Stops the effect, puts the lamps back, and returns `warnings` for lamps that did not follow |
| `run_command` | `text` | Runs one [sentence](../cli/README.md#sentences-it-understands) |

_Table 1. The tools. There is none for one lamp, for color, for Spaces or for light patterns._

`set_room` with neither `on` nor `brightness` changes nothing that you can see.

## Results and errors

A tool answers with JSON as text. `set_room`, for example, returns the room's name, what was set and `warnings`. A warning means that the bridge took the change but a lamp may not have followed, for example because it has no power, so the agent should not promise you that it is on. A failure is an MCP error result with a plain message, such as `no room matches attic` or `bridge is not paired`.

An unknown name is always an error. If a part of a name fits several rooms, the error lists them, so the agent can ask you which one.

## Effects belong to the agent's process

`animate_room` returns as soon as the effect starts. The effect then runs inside the MCP server for about 22 seconds. If the agent disconnects before that, the effect ends and the lamps go back to how they were. It also ends when the agent sets that room or plays a scene in it, so the new light stays.

The page does not show these effects and cannot stop them. Ask the agent to stop, or recall a scene once it has ended. The [test plan](test-plan.md) lists what is checked automatically.
