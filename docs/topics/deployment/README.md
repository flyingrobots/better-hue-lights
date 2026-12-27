---
title: Run it on an always-on Mac
summary: Start the server with macOS, reach it from your phone over a private network, and update it later.
type: how-to
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Run it on an always-on Mac

Do this when the page works on your own machine and you want it on every phone in the house. You end with a server that starts at login and an address that only your own devices can open.

## Before you begin

You need a Mac that stays on, on the bridge's network, with [Bun](https://bun.sh) and [Node](https://nodejs.org) installed. It was tested with Node 26. You also need [Tailscale](https://tailscale.com) on the Mac and on each phone, or another private network that you trust.

> [!WARNING]
> The page has no login. Do not use Tailscale Funnel, a public tunnel or a port forward on your router. Each of them gives the whole internet your light switches.

## Install it on the Mac

Follow [Get started](../../../README.md#get-started) on that Mac, including pairing. The key belongs to the user account that ran `pair`, and the server must run as the same account.

The examples below use `/opt/better-hue-lights` for the checkout. Use your own folder. Its name must be `better-hue-lights` if you plan to use the deploy script.

## Start it with the Mac

macOS starts a program at login from a LaunchAgent. Save this as `~/Library/LaunchAgents/dev.flyingrobots.better-hue-lights.plist`, with your own paths:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.flyingrobots.better-hue-lights</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>--experimental-strip-types</string>
    <string>src/web-server.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/opt/better-hue-lights</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/opt/better-hue-lights/web.log</string>
  <key>StandardErrorPath</key>
  <string>/opt/better-hue-lights/web.log</string>
</dict>
</plist>
```

_Listing 1. An illustrative LaunchAgent. `command -v node` prints the path for the first argument._

It uses Node and not Bun for a reason: on the Mac where this runs, a Bun process started by macOS could not connect to the bridge, while Node could. The cause is not known. Bun works when you start it from a terminal.

Load it, then check that it answers:

```bash
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/dev.flyingrobots.better-hue-lights.plist
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4527/api/house
```

_Listing 2. A `200` means that the page and the bridge both work. If it says anything else, read `web.log`._

The server is still private to the Mac itself at this point.

## Open it on your phone

Tailscale Serve gives the page an HTTPS address that works only on your own tailnet:

```bash
tailscale serve --bg 4527
```

_Listing 3. Illustrative, because it was not run for this page. It prints the address, which looks like `https://hue.example.ts.net`._

Open that address on a phone that has Tailscale connected. On an iPhone you can then [add it to the Home Screen](../web-app/README.md#on-a-phone). To undo it, run `tailscale serve reset`, which removes everything that this Mac serves.

If you use another private network, set `BETTER_HUE_LIGHTS_HOST` to the Mac's address on that network only. With `0.0.0.0`, every device that can reach the Mac has the lights. If you open the page by a name of your own, such as `lights.example.org`, list that name in `BETTER_HUE_LIGHTS_ALLOWED_HOSTS`, because the server refuses names it does not know.

## Settings

All settings are environment variables, and all are optional.

| Variable | Default | What it sets |
| --- | --- | --- |
| `BETTER_HUE_LIGHTS_HOST` | `127.0.0.1` | The address the server listens on |
| `BETTER_HUE_LIGHTS_PORT` | `4527` | The port |
| `BETTER_HUE_LIGHTS_ALLOWED_HOSTS` | None | More names for the server, separated by commas. IP addresses, names without a dot, and names that end in `.local` or `.ts.net` always work |
| `BETTER_HUE_LIGHTS_THUMB_DIR` | `thumbs` in the config folder | Where scene previews are kept |
| `BETTER_HUE_LIGHTS_BLENDER` | The usual places | The Blender executable |
| `XDG_CONFIG_HOME` | `~/.config` | The parent of the `better-hue-lights` config folder |

_Table 1. Settings of the server. For a LaunchAgent, put them in an `EnvironmentVariables` dictionary._

The [command line](../cli/README.md) and the [MCP server](../mcp/README.md) look for the web server on their own machine. If yours is on another one, set `BETTER_HUE_LIGHTS_URL` where they run, for example to `https://hue.example.ts.net`. The default is `http://127.0.0.1:4527`. Without it, they talk to the bridge by themselves, and the page cannot see or stop what they start.

The config folder holds your key, Spaces, lamp positions, saved patterns and the health diary, so it is the one folder to back up.

## Update it

On the Mac, get the new code, build the page and restart the server:

```bash
git pull
bun install
bun install --cwd web
bun run web:build
launchctl kickstart -k "gui/$(id -u)/dev.flyingrobots.better-hue-lights"
```

_Listing 4. Update in place. Stop a running effect or pattern first, so that its lamps go back before the restart._

An open page reconnects by itself. Reload it to get the new version.

## Deploy from another Mac

If you change the code on a laptop, `scripts/deploy.sh` builds there, copies the result to the server over SSH, restarts it and checks the site. The server needs the steps above once first.

> [!CAUTION]
> The script deletes files on the server that are not in your checkout, inside `src`, `certs`, `schemas` and `web/dist` of the folder you name. It touches nothing else there, and refuses a folder whose name is not `better-hue-lights`.

1. Copy the example settings, then fill in your own values:

   ```bash
   mkdir -p ~/.config/better-hue-lights
   cp -n scripts/deploy.env.example ~/.config/better-hue-lights/deploy.env
   ```

   _Listing 5. `-n` keeps a file that you already have. The example explains each value._

2. Deploy:

   ```bash
   scripts/deploy.sh
   ```

   _Listing 6. Deploy. A good run ends with a line such as `deployed rooms=6 lights=12 scenes=11`._

If a setting is missing, the script names it and stops before it builds or copies anything. `BETTER_HUE_LIGHTS_DEPLOY_ENV` names a different settings file. While the server restarts, one `502` from the site is normal, and the script tries again.

Keep `deploy.env` out of the repository, because it describes your network. The [test plan](test-plan.md) lists what the script is checked for.
