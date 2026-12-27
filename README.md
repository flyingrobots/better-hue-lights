# Better Hue Lights

Run your Philips Hue lights from a page on your own network. Better Hue Lights talks straight to the Hue bridge in your house, so it needs no cloud account, no subscription and no internet connection once it is installed.

![The Rooms page: a list of rooms with power switches on the left, and six living room scenes shown as small 3D renders lit in each scene's colors.](docs/images/rooms-scenes.webp)

_Figure 1. The Rooms page, with a made-up house. Each scene card is a 3D render lit by that scene's own colors, so you can pick a scene by how it looks and not by its name._

It adds what the Hue app lacks, such as those previews and patterns that move across a room, and it leaves the Hue app in charge of setup.

## What it does

The page covers everyday lighting, and a command line tool and an MCP server reach the same bridge for scripts and AI agents.

| Feature | What you get |
| --- | --- |
| [Rooms and lights](docs/topics/web-app/README.md) | Power, brightness, white and color for a room, a zone or one lamp, on a phone or a desktop |
| [Scenes](docs/topics/scenes-and-effects/README.md) | Your Hue scenes as 3D previews. Try one, then apply it, fade to it over up to 30 minutes, or go back to the light you had. Or start an effect, such as the candle that runs inside a bulb |
| [Spaces](docs/topics/spaces/README.md) | One tap for the whole house, such as Awake, Sleep or your own movie night |
| [Light patterns](docs/topics/light-patterns/README.md) | Waves, plasma, a storm or an aurora that moves across the room, lamp by lamp. Describe your own to an AI agent, and see it on the page before a lamp changes |
| [Live updates](docs/topics/architecture/README.md) | A wall switch or another app shows up on the page by itself |
| [MCP server](docs/topics/mcp/README.md) | An AI agent can read the house, set rooms, scenes, Spaces, effects and patterns, make new patterns, and signal to you with a lamp |
| [Command line](docs/topics/cli/README.md) and [HTTP API](docs/topics/http-api/README.md) | JSON in and out for your own scripts, and a lamp that blinks when a build is done |

_Table 1. The main features. Each name links to the page that describes it in full._

The bridge stays the only record of your rooms, scenes and lights, so both apps show the same house.

## What you need

Setup takes a Mac on the same network as the bridge, because finding the bridge uses a macOS tool.

| Requirement | Why |
| --- | --- |
| A Hue bridge with the v2 API | It runs the lights. Only a square v2 bridge, model `BSB002`, has been tested |
| [Bun](https://bun.sh) | It installs the packages and runs the app. Tested with 1.4.5 |
| [Blender](https://www.blender.org), optional | It renders the scene previews. Without it, a scene card shows a plain color swatch |

_Table 2. Requirements. If you already know the bridge's address, `pair --bridge` skips the macOS search, but other systems have not been tested._

You do not need a Hue developer account, because the bridge itself hands out the key when you press its button.

## Get started

These steps take you from a clone to a working page on your own machine.

1. Get the code and build the page:

   ```bash
   git clone https://github.com/flyingrobots/better-hue-lights.git
   cd better-hue-lights
   bun install
   bun install --cwd web
   bun run web:build
   ```

   _Listing 1. Install and build. Nothing here contacts the bridge._

2. Pair with the bridge. Run this, then press the round button on top of the bridge when it asks:

   ```bash
   bun src/cli.ts --human pair
   ```

   _Listing 2. Pair with the bridge. The command waits up to five minutes for the button, then stores a key that only your user account can read._

3. Start the server and open <http://127.0.0.1:4527>:

   ```bash
   bun run serve
   ```

   _Listing 3. Start the server. It listens on your own machine only, until you decide otherwise._

You should see your rooms. If you do not, [troubleshooting](docs/topics/troubleshooting/README.md) starts from what you see on the screen.

## Before you share it

> [!WARNING]
> The page has no login. Anyone who can reach its port can control your lights, so do not put it on the public internet.

The server answers only on `127.0.0.1` by default. It also refuses requests that other websites send through your browser. To use it from your phone, put it behind a private network such as Tailscale, as [run it on an always-on Mac](docs/topics/deployment/README.md) explains.

## Learn more

The [documentation index](docs/README.md) lists every page. If you want to know how the parts fit together, read [how Better Hue Lights works](docs/topics/architecture/README.md). If you want to change the code, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Status and license

This is a personal project at version 0.1.0, built around one house, so expect rough edges with other bridges and lamps. The code is under the [Apache License 2.0](LICENSE), and [NOTICE](NOTICE) has the attribution.

Better Hue Lights is independent. It is not made, endorsed or supported by Philips Hue or Signify, and those names belong to their owners.
