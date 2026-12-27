---
title: Troubleshooting
summary: Start from what you see and get to a fix for pairing, the page, lamps, scenes and patterns.
type: troubleshooting
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Troubleshooting

Find the heading that matches what you see. Nothing here can damage the bridge, and your rooms and scenes stay safe in it throughout.

## No Hue bridge answered on the local network

`discover` and `pair` print this when nothing replied to the search.

1. Check that this Mac and the bridge are on the same network. A guest network or a VPN often keeps them apart.
2. Check that the bridge's lights are on and that the Hue app works on the same Wi-Fi.
3. Skip the search and name the bridge. The Hue app shows its address in the bridge settings:

   ```bash
   bun src/cli.ts --human pair --bridge 192.0.2.10
   ```

   _Listing 1. Illustrative. Put your own bridge's address in place of `192.0.2.10`._

The search uses the macOS tool `dns-sd`. On another system it fails, so step 3 is the only way, and it is untested there.

## The link button was not pressed

`pair` ends with `link button was not pressed before the timeout` if the press comes too late. Run it again and press the round button after the prompt appears. `--timeout 600` gives you ten minutes.

If the bridge answers with another reason, the command prints that reason as it came.

## The page says that the web build is missing

The browser shows `web build is missing; run bun run web:build`. Run that command in the project folder, then reload. The server does not need a restart.

If the build itself fails, run `bun install --cwd web` first.

## The page opens but shows no rooms

A message says `Could not read the house`. Ask the server directly:

```bash
curl -s http://127.0.0.1:4527/api/house
```

_Listing 2. Runnable. A long answer that starts with `homeGroupedLightId` means that the bridge is fine and the page needs a reload._

An answer with `error` says what is wrong.

| The error says | Do this |
| --- | --- |
| `bridge is not paired` | [Pair](../bridge/README.md#pair) as the same user that runs the server, then restart the server |
| `did not answer within 10 seconds` | Check the bridge's power and network cable |
| `does not match` | The address now belongs to another bridge. Pair again |
| `is not a name this server answers to` | Add the name to [`BETTER_HUE_LIGHTS_ALLOWED_HOSTS`](../deployment/README.md#settings), then restart the server |
| `bridge returned HTTP 403` | The bridge no longer knows the key, for example after a reset. Pair again |

_Table 1. Errors from `/api/house`. A server that already runs keeps the old key until you restart it._

If the server runs as a macOS service and only the service fails, see [why it runs under Node](../deployment/README.md#start-it-with-the-mac).

## A lamp does not react

Settings lists lamps that are not answering. The bridge keeps the state you asked for, so the page can say On while the lamp is dark.

1. Check that the lamp has power. A wall switch that is off is the usual cause.
2. Give it a moment after the power is back.
3. If it comes and goes, open [Lamp health](../web-app/README.md#lamp-health) in Settings. It tells a wall switch from a weak signal, as well as the times allow.
4. If it stays on the list, try the lamp in the Hue app. If that fails too, the fault is between the bridge and the lamp.

The dot on the gear goes away by itself when every lamp answers.

## Scene cards show a flat color and no picture

The server could not render the preview. Scenes still work. Ask for the missing pictures by hand to see the reason:

```bash
bun run bake:thumbs
```

_Listing 3. Runnable after pairing. It renders only what is missing, and prints how many it made._

`Blender is not installed` means that none was found in the usual places. Install Blender, or set `BETTER_HUE_LIGHTS_BLENDER` to its executable. Then reload the page, because it does not try a failed picture again until then.

## A pattern is slow or steps from lamp to lamp

The Floorplan says how it reaches the lamps. If it says that they take turns, the room has no entertainment area with exactly its lamps. Make one in the Hue app, as [light patterns](../light-patterns/README.md#how-the-colors-reach-the-lamps) explains.

If a start is refused with `another app is streaming`, stop that app first. This server never takes a stream from another app.

## Still stuck

Open an [issue](https://github.com/flyingrobots/better-hue-lights/issues) with what you did, what you saw, the output of `bun --version`, your macOS version and the bridge model. Leave out `credentials.json`, your bridge ID and your addresses.
