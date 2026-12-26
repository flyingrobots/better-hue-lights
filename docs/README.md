---
title: Better Hue Lights documentation
summary: Find the page for a task, a lookup or a question about how the app works.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Better Hue Lights documentation

New here? Follow [Get started](../README.md#get-started) in the project README first. It takes you from a clone to a working page. Then come back for the details.

## Use the lights

The [web app](topics/web-app/README.md) page shows each screen, its controls and its keys. From there, [scenes and effects](topics/scenes-and-effects/README.md) covers trying a scene and the five room effects, [Spaces](topics/spaces/README.md) covers presets for the whole house, and [light patterns](topics/light-patterns/README.md) covers the Floorplan screen.

When something does not work, go to [troubleshooting](topics/troubleshooting/README.md). It is ordered by what you see.

## Set it up

[Pair with a bridge](topics/bridge/README.md) explains the key, where it is stored and how the connection is checked. [Run it on an always-on Mac](topics/deployment/README.md) puts the page on your phone through a private network.

Both pages say what they change on your machine before you run anything.

## Build on it

Choose the surface that fits your script or agent. The [command line](topics/cli/README.md) prints JSON Lines, the [HTTP API](topics/http-api/README.md) is what the page itself uses, and the [MCP server](topics/mcp/README.md) is for AI agents. [Entertainment streaming](topics/entertainment/README.md) sends colors to an entertainment area 50 times a second.

All of them share one pairing, so you pair once.

## Understand and change it

[How Better Hue Lights works](topics/architecture/README.md) explains the parts and the rules they keep. [Development](workflows/development/README.md) has the setup and the checks.

Each topic has a test plan that links its promises to named tests: [bridge](topics/bridge/test-plan.md), [web app](topics/web-app/test-plan.md), [scenes and effects](topics/scenes-and-effects/test-plan.md), [Spaces](topics/spaces/test-plan.md), [light patterns](topics/light-patterns/test-plan.md), [entertainment](topics/entertainment/test-plan.md), [HTTP API](topics/http-api/test-plan.md), [command line](topics/cli/test-plan.md), [MCP server](topics/mcp/test-plan.md) and [deployment](topics/deployment/test-plan.md).

## Known gaps

These things are true of the documentation today, and no page claims otherwise.

| Gap | What it means for you |
| --- | --- |
| One bridge | Everything was tried with one `BSB002` bridge. Other models are unknown |
| One system | Finding a bridge and the deploy script need macOS. Linux and Windows are untested |
| Patterns and streaming | Tests check them against a stand-in bridge. No written record describes how they look on real lamps |
| Screenshots | They show a made-up house, not a photograph of real light |

_Table 1. What has not been checked. A report about any of these is useful._

If you can fill a gap, open an [issue](https://github.com/flyingrobots/better-hue-lights/issues).

## Colophon

An AI agent, Grok Build, wrote these pages on 2026-12-26 for James Ross, from the source code, the tests and output it observed. The links, captions and test names were checked by script. Human review is pending.
