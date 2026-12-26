# Better Hue Lights

`better-hue-lights` controls a Philips Hue bridge on the local network. It pairs with the bridge, exposes rooms, scenes, lights, and animations over MCP, and accepts the same lighting instructions from typed text or a voice transcript. A local web UI sets room power, brightness, scenes, animations, and each light's warmth and color.

Discovery reports a bridge by name, id, `.local` host, and model, for example `Hue Bridge`, id `001788FFFE123456`, host `001788123456.local`, model `BSB002`. The bridge ids and the site address in this file are made up.

## Get an application key

A LAN app does not need a Hue developer account or a cloud client id. The bridge mints the key itself. Physical access is the authorization step.

1. Stay on the same network as the bridge.
2. Run `bun src/cli.ts --human pair`.
3. When the command says to, press the round link button on the bridge.
4. The command stores the key in `~/.config/better-hue-lights/credentials.json` with mode `0600` and does not print the key.

The pairing request is `POST https://<bridge>/api` with `{"devicetype":"better-hue-lights#<host>","generateclientkey":true}`. Until the button is pressed, the bridge answers with error type 101, `link button not pressed`. After a successful press, `username` is the application key sent later as the `hue-application-key` header.

A developer account at [developers.meethue.com](https://developers.meethue.com/) is only required for the remote cloud API. This project stays on the local bridge.

| Step | What you do | What the bridge does |
| --- | --- | --- |
| Discover | `bun src/cli.ts --human discover` | Advertises `_hue._tcp` and answers `GET /api/config` |
| Authorize | Press the round link button | Opens a short pairing window |
| Pair | `bun src/cli.ts --human pair` | Returns an application key |
| Control | `bun src/cli.ts --human lights` | Accepts CLIP v2 calls that carry the key |

_Table 1. Local pairing for this bridge. The key is created on the LAN; no developer portal login is involved._

## MCP server

The MCP server is the control surface for an agent. Voice and typing both become text; the agent, or `run_command`, turns that text into a room, scene, or animation action. Existing public Hue MCP servers were not reused: they mostly wrap the raw API, often skip bridge certificate checks, and do not share this project's pairing store or room model.

An MCP client starts the server with `bun src/mcp.ts` from this folder, under the name `better-hue-lights`. Reload the client's MCP servers if the current session does not list it.

| Tool | What it does |
| --- | --- |
| `house_snapshot` | Rooms, zones, lights, and scenes |
| `set_room` | On, off, or brightness for one room or zone |
| `recall_scene` | Activate a scene in a room |
| `animate_room` | Start `breathe`, `chase`, `ember`, `tide`, or `aurora` |
| `stop_animation` | Stop and restore the previous light state |
| `run_command` | Interpret one spoken or typed sentence |

_Table 2. MCP tools. Live calls need a paired bridge._

Typed or spoken examples, illustrative until the bridge is paired:

```text
turn the kitchen off
set the living room to 40 percent
play Relax in the living room
animate the kitchen with breathe
stop the animation
```

_Listing 4. Instructions `run_command` and `better-hue-lights command` accept. Room and scene names must match the bridge._

The same sentences work from the CLI:

```sh
bun src/cli.ts --human command "turn the kitchen off"
```

_Listing 5. Local typed control. This command is runnable only after pairing._

Animations write ordinary CLIP v2 light updates with short transitions. They are room-scoped, restore the previous on/brightness state when they end, and do not use the Entertainment stream described below.

## Web UI

The page is a thin client. The server reads and writes the bridge. The bridge remains the source of truth, so this UI does not keep a Postgres copy of light state. The server keeps rooms, scenes, Zigbee reachability, and the home grouped light in memory for up to 60 seconds. `GET /api/house` refreshes that cache. A light, room, scene, or space write then rereads only the lights.

Build the page, then serve it on localhost:

```sh
bun install --cwd web
bun run web:build
bun src/web-server.ts
```

_Listing 6. Local web server. It listens on `127.0.0.1:4527` and reads `~/.config/better-hue-lights/credentials.json`. Bun can run this file on a login shell. A LaunchAgent on a Mac runs the same file with Node, because a launchd Bun process there could not open a connection to the bridge._

The page is a sans-serif control surface, at most 1000px wide. Spaces, Rooms, and Floorplan sit in a segmented control, and Settings is an icon button. Spaces shows one compact card per space, and a card gets an amber border when the house currently matches it. Rooms shows one selected room at a time, with a room switcher beside it on a wide screen and a horizontal room bar on a narrow screen. Hue zones are listed under the rooms. The selected room stays selected after a refresh. That room has a header card for power, brightness, and a Temp / Color picker, then Scenes and Lights tabs. The Scenes tab shows a grid of 3D scene previews lit by that scene's brightness-weighted colors, with a color share bar under each preview and a brightness ruler under the color chips, and each thumbnail is a Cycles render served by the app and refreshed when that scene's lighting changes, plus an Effects toolbar. The Lights tab shows the room's lamp cards, each with a live color swatch, a color-mode readout, a brightness track tinted with that lamp's color, and the same picker. Each room row in the switcher has its own power switch. Turning a room off saves that room's light states, and turning it back on restores those states when a saved snapshot exists. Tapping a scene card recalls that scene immediately so the room can be auditioned, and a sticky bar asks to Apply or Cancel before the scene is committed. Cancel restores the room lights saved at the start of the preview. Switching rooms, or leaving Rooms, cancels an uncommitted preview first. Settings lists lights that are not answering Zigbee in a warning card, and it holds the Light, Dark, and System control plus Refresh and Command. When any light is silent, the Settings icon shows a warning dot. The Zigbee list is only on Settings. A failed write, or a write the bridge stores with a warning, shows a short toast that dismisses itself. The toast does not list device ids. `Esc` opens the command box, or cancels a scene preview while one is open. `Enter` applies a scene preview. `1`, `2`, `3`, and `4` open Spaces, Rooms, Settings, and Floorplan. On Rooms, `j` and `k` move between rooms. Theme can be light, dark, or system.

A space sets several rooms at once. It starts with three presets: Awake turns every light on at full brightness and a neutral white, Sleep leaves the bathroom at 20 percent and turns everything else off, and All off turns every light off. A bridge with no room called Bathroom gets no Sleep card. "+ Save current" asks for a name and saves every room as it is now. The pencil on a card opens a dialog with its name and, for each room, On, Off, or Leave as is, plus a brightness. Sleep can be edited but not deleted, and Awake and All off have no pencil. A saved room holds one brightness, the average of its lit lamps, and one color: the average white, or the first colored lamp's color when most are colored. So a room with several colors, or with only some lamps on, does not come back lamp for lamp. A Hue scene does that.

Spaces are kept in `~/.config/better-hue-lights/spaces.json` on the machine that runs the server, so every phone and laptop shows the same ones. The file is written on the first save, and without it the presets are used. The server refuses to use or overwrite a damaged file, and names it in the error. Each space is `{ id, title, detail, actions }`, and each action is `{ roomId or home: true, on, brightness?, mirek? or xy? }`. A `home` action covers every room that has no action of its own. A room that nothing covers is left alone. A space that wants the same thing everywhere is one write to the home group, and any other is one write per room group. A light in no grouped room is written on its own.

| Request | Effect |
| --- | --- |
| `GET /api/spaces` | Lists the spaces. |
| `POST /api/spaces` with `{ title, current: true }` | Saves the house as it is now as a new space. |
| `POST /api/spaces` with `{ id?, title, detail?, actions }` | Creates a space, or replaces the one with that `id`. |
| `POST /api/spaces/:id` | Applies the space to the lights. |
| `DELETE /api/spaces/:id` | Deletes a space. Presets are refused. |

_Table 4. Space routes. `detail` is written from the actions when it is left out._

A Hue zone has the same power, brightness, color, scenes, lights, effects, and pins as a room, and a Zone tag next to its name. Each lamp in it also shows its room. `GET /api/house` lists zones after the rooms in `rooms`, with `kind: "zone"`, and `/api/rooms/:id` takes a zone id too. A scene names its room or zone in `roomId`. Zones overlap rooms and each other, so a write to a zone holds off the controls of every room and zone that shares a lamp with it until it finishes. Spaces are made of rooms only, because setting a room and a zone together could write one lamp twice. In typed commands a room wins when a name fits both, and a zone's name has to be given in full words, as in "turn work off".

The star on a scene card pins it to the top of its room. Pinned scenes keep the room's order. A room with more than 8 scenes also has a filter by name and a Pinned button that hides the rest, and both reset when you switch rooms. `Esc` in the filter empties it. Pins are kept in the browser under `better-hue-lights-pinned-scenes`, so a phone and a laptop each have their own.

A scene with two or more palette colors has a Play Dynamic button, on its card while it is active and in the preview bar. The bridge then moves the lamps through the palette by itself, so the server sends one write instead of one per lamp every 900 ms, which is how the Effects buttons work. The card shows a Dynamic badge while the bridge reports `dynamic_palette`. Stop recalls the scene normally. `POST /api/scenes/:id/recall` takes `{ "dynamic": true }` for this, and it first ends an effect running in that room. Cancelling a preview plays the earlier scene again if it was moving. A scene the Hue app saved with `auto_dynamic` starts moving on a normal recall too, so Stop may not hold it still.

The Effects button of the running effect has an amber border and dot, and Stop is off when nothing is running. While the effect is in a room or zone that is not on screen, a pill at the top of every page names it and has its own Stop. One effect runs at a time. It ends by itself after 24 steps, about 22 seconds, or longer in a big zone. Starting another waits for the first to put its lamps back, and Stop then returns to the light before both. `GET /api/house` and the `house` message carry `activeAnimation`, which is `{ roomId, room, animation }` or null. So do the answers of `POST /api/animations` and `POST /api/animations/stop`, and an `animation` message on `GET /api/events` tells every open page about a change. Only effects started through the web server are known to it. The MCP server and the CLI are separate processes, so the page neither shows nor stops theirs.

The page follows the bridge, so a wall switch, a voice command, or another app shows up without Refresh. The server keeps one connection to the bridge's event stream, `GET /eventstream/clip/v2`, with the same certificate and bridge ID checks as every other call. It opens when the first page connects, and it reconnects after 1 s, doubling to 30 s, when the bridge drops it. `GET /api/events` passes the changes on as Server-Sent Events: a `house` message with everything when a page connects or the set of rooms, lights, or scenes changes, then a `patch` message with only the changed lights and scenes, at most every 100 ms. A `: keepalive` comment every 25 s keeps an idle connection open through Tailscale. A slider being dragged and an uncommitted scene preview are never overwritten. A finished write stays on screen for 1.5 s, because the bridge can report the steps of a drag late, so an outside change to that light in that time appears just after it.

Each lamp card shows only what the bridge says that lamp can do. The house model names it in `capabilities`:

| `capabilities` | The bridge reports | The card shows |
| --- | --- | --- |
| `switch` | none of the below | Power |
| `dimmable` | `dimming` | Power and brightness |
| `white_ambiance` | `color_temperature.mirek_schema` | Those, and a warm-to-cool bar |
| `color` | `color` | Those, and the color picker |
| `gradient` | `gradient` | The same as `color`. A color fills the whole strip |

_Table 5. What a lamp card shows for each kind of lamp._

Each light in `GET /api/house` also carries `dimmable`, `gamut`, `gamutType`, and `effects`, which are the bridge's own effects such as candle. The page does not offer those yet.

The picker keeps color and white apart. White has a warm-to-cool bar with Candle, Warm, Neutral, and Daylight stops. Color comes in three styles: Sliders has a Hue bar and a Vividness bar, 2D Pad has hue across and vividness up, and Swatches has 16 colors for one tap. The choice applies to every picker, and the browser keeps it under `better-hue-lights-picker-style`. A swipe that starts on the pad picks a color instead of scrolling the page. The arrow keys move the pad too.

Hue is an OKLCH hue, and vividness is a share of the strongest color Hue Gamut C can show at that hue, so the pale colors that fill most of a CIE xy wheel take up only the first third of the Vividness bar, and the same share of the pad. A color outside the lamp's own gamut moves to the closest one it can show, and the bars, pad, and swatches are painted with the result. On an old Gamut B bulb the cyan part therefore looks white. A lamp that reports no gamut is treated as Gamut C, and so is a room or zone whose color lamps have different ones.

While a finger moves, the page starts a write at most every 150 ms, waits for each one to finish, and always sends the value you let go on last. `LIVE_WRITE_MS` in `web/src/App.vue` sets that gap. A room choice is one write to the room's grouped light. It leaves dark lamps dark, unless every lamp in the room is off, in which case it turns the room on.

On a phone the Scenes tab puts the Effects buttons above the scenes, shows two cards per row, and scrolls with the page. The command box closes with its `×` button or a tap outside it. To install the page on an iPhone, open it in Safari and choose Share, then Add to Home Screen. It then opens without browser controls, and it still needs Tailscale connected.

On the server, which is a Mac, the app lives in its own `better-hue-lights` folder. LaunchAgent `dev.flyingrobots.better-hue-lights` starts `/opt/homebrew/bin/node --experimental-strip-types src/web-server.ts` and keeps it on `127.0.0.1:4527`. Tailscale Serve advertises that listener as `svc:hue`, tailnet only. On 2026-12-25, its `https` address returned the page, and `/api/house` returned 7 rooms, 24 lights, and 192 scenes. The plain `http` address did not answer. Funnel is not enabled.

`scripts/deploy.sh` builds the page, copies the app to the server, restarts the LaunchAgent, and checks the site. Its settings live in `~/.config/better-hue-lights/deploy.env`, outside the repository: the SSH target, the server's folder, and the site address. To set up a machine for deploys, copy `scripts/deploy.env.example` there and fill it in. `BETTER_HUE_LIGHTS_DEPLOY_ENV` names a different file. If the file or a setting is missing, the script says which and stops before it builds or copies anything.

## Entertainment streaming

The server can stream colors to a Hue entertainment area 50 times a second. Areas are set up in the Hue app. Each area has numbered channels, one per lamp or per segment of a gradient lamp, with an x, y, and z position in the room from -1 to 1.

| Request | Effect |
| --- | --- |
| `GET /api/entertainment` | Lists the areas with their channels, and the running `stream` or null. |
| `POST /api/entertainment/start` with `{ area, channels? }` | Starts a stream. `area` is an id or a name. |
| `POST /api/entertainment/stop` | Ends the stream and releases the area. |

_Table 6. Entertainment routes. `stream` is `{ areaId, area, framesSent, runningMs }`._

```sh
curl -X POST https://hue.example.ts.net/api/entertainment/start \
  -d '{"area":"Music area","channels":[{"channelId":0,"r":65535,"g":0,"b":0}]}'
```

_Listing 7. Holds the first lamp of the Music area at red and the other at black until a stop. Levels run from 0 to 65535. This example has not been run on the lamps._

Starting takes over the area's lamps. A channel that is given no color is black, so a start without `channels` turns the area dark. The colors are repeated in every frame until the stream stops. To send moving colors, use a light pattern from the next section.

The bridge carries one stream at a time. Starting another area ends this server's own stream first, and a start is refused while another app is streaming. It also ends an effect that is running on the same lamps. When the bridge ends the stream, for example because another app stopped the area, the server logs the reason and does not reconnect. If the server dies while streaming, Hue documents that the bridge releases the area after about 10 seconds without a frame.

The stream goes to UDP port 2100 on the bridge over DTLS 1.2, with the application key as the identity and the client key as the pre-shared key. `src/hue-dtls.ts` uses `node-dtls-client`, because neither Node nor Bun has DTLS. A frame that is late is skipped, not sent in a burst.

## Floorplan and light patterns

The Floorplan page shows a set of lamps from above and moves a light pattern across them. Drag each dot to where its lamp is, or focus a dot and use the arrow keys. The canvas previews the pattern, and the lamps do not change until Start. Stop puts every lamp back to how it was, including the ones that were off.

| Pattern | API name | What it does |
| --- | --- | --- |
| Wave | `wave` | A band of color crosses from left to right, each in the next color |
| Plasma | `plasma` | Four waves of different length and direction add up to slow, folding colors |
| Storm | `storm` | A dim indigo sky, with lightning that is brightest near where it strikes and fades fast |
| Aurora | `aurora_spatial` | Green, teal, and violet bands drift along x |

_Table 7. Light patterns. Storm flashes at most three times in any second, at every speed the API accepts._

A set of lamps is an entertainment area, a room, or a zone. How its colors are sent depends on the set:

| Mode | When | How |
| --- | --- | --- |
| `stream` | An entertainment area, or a room or zone whose dimmable lamps are exactly those of one area | Every lamp, 50 times a second |
| `writes` | Any other room or zone | One lamp at a time, at most ten writes a second |

_Table 8. How a pattern reaches the lamps. With `writes`, a room of five lamps changes each lamp about twice a second, and the lamp fades in between. An area that also covers another room is not used, because the pattern would change that room too._

An area's dots start where the Hue app has them. The bridge has no positions for a room or a zone, so those dots start in two rows until they are dragged. Moved dots are kept in `~/.config/better-hue-lights/floorplan.json`, and the positions in the Hue app do not change.

| Route | What it does |
| --- | --- |
| `GET /api/spatial` | Lists the `stages`, each with its dots and its mode, and the `running` pattern or null |
| `POST /api/spatial/start` with `{ stage, shader, speed?, intensity? }` | Starts a pattern, or changes the one that runs on that stage. `stage` is an id, `speed` is 0.25 to 2, and `intensity` is 0 to 1 |
| `POST /api/spatial/stop` | Stops the pattern and puts the lamps back |
| `PUT /api/floorplan/:id` with `{ points: { "<dot id>": { x, y } } }` | Moves dots. Both axes run from -1 to 1, and y is 1 at the front of the room |
| `DELETE /api/floorplan/:id` | Puts the dots back to where they started |

_Table 9. Pattern and floorplan routes._

One pattern runs at a time. Changing one of its lamps from the page ends it first, and so does starting an effect, a space, or a plain stream. If another app takes over the stream, the pattern ends and the lamps are left to that app. MCP tools and the CLI run in their own process and do not end a pattern.

`src/spatial-shaders.ts` holds the patterns. Each one is a function of place, time, and a seed, so the server and the page draw the same picture from the same few numbers.

## Commands

Default output is JSON Lines. Pass `--human` for prose. `--help` describes the command, and `--schema` prints the message schemas in `schemas/`.

| Command | Result |
| --- | --- |
| `discover` | One `bridge` line per Hue bridge found by mDNS |
| `pair [--bridge HOST] [--timeout SEC]` | Waits for the link button, then stores credentials |
| `lights` | One `light` line per light |
| `set ID [--on\|--off] [--brightness 0-100]` | Updates one light |
| `command WORDS` | Runs a spoken or typed room, scene, or animation instruction |

_Table 3. CLI commands, including the shared typed-command path._

Discovery prints one line for each bridge it finds:

```sh
bun src/cli.ts --human discover
```

```text
Hue Bridge  001788FFFE123456  001788123456.local  BSB002
```

_Listing 1. Discovery output, with a made-up id and host._

Before pairing, `lights` exits 1:

```text
{"_schema":{"id":"better-hue-lights.cli.error","version":"1.0.0"},"kind":"error","code":"not_paired","message":"pair with the bridge before listing lights"}
```

_Listing 2. Observed JSON Lines error when no application key is stored._

## TLS

The bridge certificate is issued to the bridge id, not to the IP address, and it is signed by the Philips Hue `root-bridge` CA in `certs/hue-bridge-ca.pem`. The client verifies that CA and checks that the certificate common name matches the bridge id. It does not disable TLS verification. Requests to the same bridge reuse one keep-alive HTTPS agent, with at most four sockets.

## Checks

```sh
bun test
bun run typecheck
bun run --cwd web typecheck
```

_Listing 3. Local checks. These commands do not contact the bridge. The two tests that open a real DTLS link need OpenSSL 3 or newer and are skipped without it._

This README is agent-written and still needs a human review.
