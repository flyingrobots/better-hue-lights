---
title: How Better Hue Lights works
summary: The parts, how a change travels between them, and the rules that keep the page and the lamps in step.
type: explanation
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# How Better Hue Lights works

Better Hue Lights is a small server between your browser and the Hue bridge. The bridge owns the truth about your house, and everything here is either a view of it or a request to change it.

## The parts

Three front doors share one core. The page always goes through the web server. The command line and the MCP server do so too when it is up, and otherwise call the core in their own process.

```mermaid
flowchart LR
    page["Page in the browser"] -->|"HTTP and live events"| server["Web server"]
    agents["Command line and MCP server"] -->|"HTTP, when the web server is up"| server
    agents -->|"When it is not"| core["Lighting core"]
    server --> core
    core -->|"HTTPS, checked certificate"| bridge["Hue bridge"]
    core -->|"DTLS stream, 50 frames a second"| bridge
    bridge -->|"Change events"| server
    server --> files[("Config folder: key, Spaces, positions, patterns, health diary, previews")]
    server -->|"Runs when a preview is missing"| blender["Blender"]
```

_Figure 1. The parts and who talks to whom. Only the core talks to the bridge, so every front door follows the same rules._

The core has no global clock, network or bridge built into its logic. Those come in as small interfaces, called ports, and the real ones are plugged in at the edge. That is why the tests can run minutes of a light pattern in milliseconds, with no bridge.

| Layer | Where | What it does |
| --- | --- | --- |
| Front doors | `src/web-server.ts`, `src/web-api.ts`, `src/cli.ts`, `src/mcp-server.ts`, `src/hue-control.ts` | Take a request, check it, call the core |
| Core | `src/house.ts`, `src/command.ts`, `src/space-mode.ts`, `src/lamp-owner.ts`, `src/effect-engine.ts`, `src/signal.ts`, `src/spatial-engine.ts`, `src/spatial-shaders.ts`, `src/spatial-recipes.ts`, `src/lamp-health.ts` and others | Decide what should happen to which lamp |
| Edges | `src/hue-http.ts`, `src/hue-dtls.ts`, `src/hue-events.ts`, `src/json-file.ts`, `src/private-file.ts`, `src/locate-bridges.ts`, `src/lamp-host.ts`, `src/server-client.ts` | Talk to the bridge, the disk and the network |
| Page | `web/src/` | Shows the house and sends requests. It never sees the key |

_Table 1. The layers. A change to a rule belongs in the core, and a change to a protocol belongs at an edge._

The rest of this page is about the rules that these parts keep between them.

## The bridge owns the truth

There is no database of lights. The server keeps the last reading in memory for up to 60 seconds, and every write is followed by a fresh read of the lights. If you switch a lamp in the Hue app, the app is right and this server catches up.

What the server does store is only what the bridge cannot: your Spaces, where you placed lamps on the Floorplan, your saved patterns, a diary of when each lamp stopped and started to answer, and rendered scene previews. If you delete all of it, your rooms and scenes are still there.

## One description of a recipe

A [pattern recipe](../light-patterns/README.md#what-a-recipe-can-hold) crosses three borders: an agent sends it, a file keeps it, and the page draws it. All three have to agree on what it can hold, so it is described once, in `spec/recipe.graphql`. The TypeScript types and the Zod checks in `src/generated/` are made from that file by [Wesley](https://github.com/flyingrobots/wesley) and [wesley-zod](https://github.com/flyingrobots/wesley-zod). The limits an agent reads in the MCP tools come from there too.

Two rules cannot be written in that file and are in the code: the flash limit, in `src/spatial-recipes.ts`, and that a recipe cannot take the name of a built-in pattern, in `src/recipe-schema.ts`.

## How a change reaches every screen

The bridge has a feed of changes, and the server listens to it from its start, because lamps also drop off while nobody looks. If no bridge is paired yet, it starts with the first page that opens after pairing.

1. You press a wall switch, and the bridge reports it on its feed.
2. The server applies the change to its copy of the house.
3. At most every 100 ms, it sends each open page only what changed.
4. The page updates, unless your finger is on that control.

If the bridge drops the feed, the server tries again after 1 second, then 2, 4 and so on up to 30, and then rereads the whole house. A page that reconnects also starts from a whole house, so a missed message cannot leave it wrong for long.

## Why the slider does not jump

Your finger and the bridge can disagree for a moment, because the bridge reports the steps of a drag late. The page therefore trusts you while you drag, and holds the finished value for 1.5 seconds before it listens to the bridge about that lamp again.

The price is small: if someone else changes the same lamp in that moment, you see it just after. The same idea protects a scene preview, which no outside change can end until you choose Apply or Cancel.

## Who may use a lamp

Two things that move the same lamp would fight, so each lamp has one mover at a time. A pattern or an effect ends when you change one of its lamps, and each ends the other. Whatever ends puts its lamps back before the next one begins, so "back" always means the light before all of them.

An effect that runs [inside a bulb](../scenes-and-effects/README.md#run-a-bulb-effect) is part of that light and not a mover. It is remembered and given back like a color.

One module decides this, `src/lamp-owner.ts`, and every change to a lamp goes through it. Changes to different lamps run side by side, and changes to the same lamp run in the order they were asked for. An effect or a pattern waits for the changes that were asked for before it, because it remembers the light it starts from, and the changes asked for after it wait until it has started.

A [signal](../scenes-and-effects/README.md#signal-with-a-lamp) gives way to everything else. It is refused while something moves one of its lamps, and it ends when anything else wants one. The lamp gets its own light back first even then, because a change can name only the brightness, and the color of the signal would stay.

A process that is told to stop ends its effect, pattern or signal first. The web server, the command line and the MCP server share that rule, in `src/shutdown.ts`. A process that is killed outright cannot do it, so its lamps stay as they are.

One mover at a time is a rule inside one process, so there should be only one. That is why the command line and the MCP server look for the web server before each request and leave the lamps to it. They act alone only if nothing answers at its address. A request that fails after the server was found is not repeated on the bridge, because the server may have done it already.

Two gaps remain. If the command line or the MCP server cannot find a web server that is running, for example because it is on another machine and [`BETTER_HUE_LIGHTS_URL`](../deployment/README.md#settings) is not set, there are two owners again. And `lights` and `set` on the command line always talk to the bridge.

## What it does not do

The page has no accounts and no login. The server refuses requests from other websites, but it trusts everyone else who can reach it, so the network has to decide who that is, which is why it listens only on `127.0.0.1` until you [put it behind a private network](../deployment/README.md).

It also does not create rooms, zones, scenes or entertainment areas. The Hue app does that well, and doing it twice would give the house two owners.
