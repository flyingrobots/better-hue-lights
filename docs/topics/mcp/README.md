---
title: MCP server
summary: Connect an AI agent to your lights, and know what each tool can change.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# MCP server

The MCP server lets an AI agent read your house and change its lights. It runs on your machine over standard input and output, so it opens no port. When the [web server](../deployment/README.md) is up, the tools work through it, and otherwise they talk to the bridge with the key from [pairing](../bridge/README.md).

## Connect an agent

Pair first, unless a web server is always up. Then add the server to your agent's MCP settings. Most clients take this shape:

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

If the web server runs on another machine or port, name it in the same entry. Without this, only `http://127.0.0.1:4527` is tried.

```json
"env": { "BETTER_HUE_LIGHTS_URL": "https://hue.example.ts.net" }
```

_Listing 2. Illustrative. Use the address where you open the page._

Restart the agent or reload its servers, then ask it which rooms you have. It should call `house_snapshot`.

## Tools

> [!CAUTION]
> Every tool changes real lights at once, except `house_snapshot`, `list_spaces`, `list_patterns`, `preview_pattern`, `save_pattern` and `delete_pattern`. `delete_pattern` cannot be undone. If your client can ask before a tool runs, leave that on until you trust the agent.

A room or a zone is given by its name or its ID.

| Tool | Input | What it does |
| --- | --- | --- |
| `house_snapshot` | None | Reads rooms, zones, lights and scenes. Marked read-only |
| `set_room` | `room`, `on?`, `brightness?` (0 to 100), `durationSec?` (0 to 6000) | Sets a room. A brightness turns it on |
| `recall_scene` | `scene`, `room`, `durationSec?` (0 to 6000) | Plays one of that room's scenes |
| `animate_room` | `room`, `animation` | Starts `breathe`, `chase`, `ember`, `tide` or `aurora` |
| `stop_animation` | None | Stops the effect, puts the lamps back, and returns `warnings` for lamps that did not follow |
| `list_spaces` | None | Lists the [Spaces](../spaces/README.md) with `id`, `title` and `detail`. Marked read-only |
| `apply_space` | `space` | Sets the whole house to a Space, by its title or ID |
| `start_pattern` | `room`, `shader`, `speed?` (0.25 to 2), `intensity?` (0 to 1) | Starts the [pattern](../light-patterns/README.md) `wave`, `plasma`, `storm` or `aurora_spatial`, or a saved one by its name or ID. `room` can also be an entertainment area |
| `stop_pattern` | None | Stops the pattern and puts the lamps back, like `stop_animation` |
| `preview_pattern` | A [recipe](../light-patterns/README.md#what-a-recipe-can-hold) | Shows a new pattern on every open page. `pages` in the answer is how many |
| `save_pattern` | A recipe | Saves a pattern, or replaces the one with the same `id` |
| `list_patterns` | None | Lists the built-in names and the saved recipes. Marked read-only |
| `delete_pattern` | `id` | Deletes a saved pattern, and answers with what it was |
| `signal_lamp` | `target`, `color?`, `pulses?` (1 to 4), `style?` | Blinks a lamp or a room, puts it back, then answers. The [signal section](../scenes-and-effects/README.md#signal-with-a-lamp) has the values and the rules |
| `run_command` | `text` | Runs one [sentence](../cli/README.md#sentences-it-understands) |

_Table 1. The tools. None sets one lamp or a color for good._

`set_room` with neither `on` nor `brightness` changes nothing that you can see.

With `durationSec` the bridge fades to the new light over that many seconds, such as 1800 for half an hour. The tool answers when the fade starts and not when it ends, and the fade goes on after the agent disconnects. The next change to the same lamps ends it.

## Make a pattern from a description

Ask for a pattern in your own words. The agent turns them into a recipe, and `preview_pattern` shows it on the Floorplan. Tell the agent what to change, and it sends the recipe again under the same `id`. Start or save it from the page, or ask the agent to.

The page knows where the front and the back of the room are, but not where your window is, so say it: "the window is at the back". A preview needs the web server, because there is no page without it. Saving works either way.

## Results and errors

A tool answers with JSON as text. `set_room`, for example, returns the room's name, what was set and `warnings`. A warning means that the bridge took the change but a lamp may not have followed, for example because it has no power, so the agent should not promise you that it is on. A failure is an MCP error result with a plain message, such as `no room matches attic` or `bridge is not paired`.

An unknown name is always an error. If a part of a name fits several rooms, the error lists them, so the agent can ask you which one.

## Where an effect or a pattern runs

`animate_room` and `start_pattern` return as soon as the lamps start to move. What happens next depends on the web server.

| | Web server is up | No web server |
| --- | --- | --- |
| It runs in | The web server | The MCP server |
| The page | Shows it and can stop it | Does not know about it |
| The agent disconnects | It goes on. An effect ends by itself after about 22 seconds, and a pattern runs until somebody stops it | It ends, and the lamps go back |

_Table 2. The two cases. The tools look for the web server before each request and wait half a second for it at most._

If the web server comes up while something runs in the MCP server, the next change ends that first. If the server is there but a request fails, the agent gets the error, and the MCP server does not try the bridge by itself. The [test plan](test-plan.md) lists what is checked automatically.
