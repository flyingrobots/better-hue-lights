---
title: HTTP API
summary: Every route the page uses, with bodies, answers, errors and live events.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# HTTP API

The web server has a JSON API, and the page uses nothing else. Start the server with `bun run serve`, and the base address is `http://127.0.0.1:4527`.

On this page: [Rules for every route](#rules-for-every-route) · [House](#house) · [Lights and rooms](#lights-and-rooms) · [Scenes](#scenes) · [Spaces](#spaces) · [Effects, commands and signals](#effects-commands-and-signals) · [Light patterns](#light-patterns) · [Entertainment](#entertainment) · [Live events](#live-events)

## Rules for every route

> [!WARNING]
> There is no login, so anyone who can reach the port can change your lights. Keep it private, and do not add it to a public proxy.

Bodies are JSON. IDs are the bridge's own, and every zone ID works where a room ID does. An error is `{"error": "..."}` with one of these codes.

| Code | Meaning |
| --- | --- |
| `200` | Done. For a write, look at `warnings` too |
| `400` | The body is wrong, the name is unknown, or the bridge refused or did not answer |
| `403` | The request came from another website, or under a name that the server does not answer to |
| `404` | No such route, or a preview that is unknown or out of date |
| `503` | No bridge is paired |

_Table 1. Status codes. A `400` can be the bridge's fault, so read the text._

Two checks keep other websites away from your lights. If a request has an `Origin` header, as every write from a browser does, it must name the address that the server was asked for. The server also answers only to IP addresses, names without a dot, names that end in `.local` or `.ts.net`, and the names in [`BETTER_HUE_LIGHTS_ALLOWED_HOSTS`](../deployment/README.md#settings). A script that sends no `Origin` passes the first check, so these checks do not replace a private network.

A write, a scene, a typed command and the stop of an effect or a pattern answer with `{ok, warnings, house}`. A warning means that the bridge stored the change but a lamp may not have followed, for example because it has no power. If the request ended an effect or a pattern, `warnings` also names each problem with putting its lamps back. The routes are for this app's own page and can change between versions.

## House

`GET /api/health` answers without asking the bridge. Its `app` is always `better-hue-lights`, which is how the command line and the MCP server find the server. The rest is the health diary, where the server notes each time a lamp stops or starts to answer.

| Field | What it is |
| --- | --- |
| `lights` | Each lamp with `lightId`, `name`, `currentReachable`, `lastChangedAt`, `drops7d`, `totalOfflineMs7d` and `tag` |
| `recent` | The 50 newest changes, newest first, each as `{at, lightId, name, reachable}` |

_Table 2. The health diary. `tag` is `flaky`, `wall_switch` or `healthy`, a [guess from the times](../web-app/README.md#lamp-health). `lastChangedAt` is null for a lamp that never changed._

A lamp that the diary has never seen counts as one that answered, so a lamp that is silent when the diary starts is noted as a drop. The diary keeps the last 2,000 changes.

`GET /api/house` reads the bridge again and returns everything. A lamp that [signals](../scenes-and-effects/README.md#signal-with-a-lamp) is shown as it was before.

| Field | What it is |
| --- | --- |
| `rooms` | Rooms, then zones. Each has `id`, `kind` (`room` or `zone`), `name`, `groupedLightId` and `lightIds` |
| `lights` | Each has its state (`on`, `brightness`, `xy`, `mirek`, `activeEffect`), what it can do (`capabilities`, `gamut`, `mirekMin`, `mirekMax`, `effects`) and `reachable` |
| `scenes` | Each has `roomId`, `active`, `dynamic`, `hasPalette`, its color shares in `allocation`, and `thumbUrl` |
| `homeGroupedLightId` | The group that holds every light |
| `activeAnimation` | The running effect as `{roomId, room, animation}`, or null |
| `activeSpatial` | The running pattern, or null |
| `revision` | Rises with each change to the server's copy |

_Table 3. The house. `mirek` is null while a lamp shows a color, `effects` lists what the bulb can run by itself, and `activeEffect` is the one that runs, or null._

The answer never holds the application key or the client key.

## Lights and rooms

Send only the fields you want to change.

| Request | Effect |
| --- | --- |
| `PUT /api/lights/:id` | Changes one lamp |
| `PUT /api/rooms/:id` | Changes a room or zone with one group write |
| `POST /api/rooms/:id/restore` | Puts back a list of lamp states. It must name each lamp of the room exactly once. `durationMs` works here too |
| `POST /api/rooms/:id/effect` with `{effect}` | Starts a [bulb effect](../scenes-and-effects/README.md#run-a-bulb-effect) on each lamp that has it, or ends them with `no_effect` |

_Table 4. Light and room routes. The first two take the fields in Table 5._

The fields are the same for both, except that only a lamp takes `effect`.

| Field | Values |
| --- | --- |
| `on` | `true` or `false` |
| `brightness` | 0 to 100. A room turns on. A lamp turns on if the value is above 0 and `on` is left out |
| `mirek` | A whole number from 153 (cool) to 500 (warm) |
| `xy` | `{"x": 0..1, "y": 0..1}`, a CIE color. A room refuses it together with `mirek` |
| `effect` | One of the lamp's `effects`, or `no_effect`. Refused together with `mirek` or `xy`, because the bridge would drop the color |
| `durationMs` | How long the lamps take to get there: a whole number from 0 to 6000000, which is 100 minutes. 400 if left out |

_Table 5. Fields. At least one besides `durationMs` is required._

This sets a room to 40 percent:

```bash
ROOM_ID="${ROOM_ID:?set ROOM_ID to an id from /api/house}"
curl -X PUT "http://127.0.0.1:4527/api/rooms/$ROOM_ID" -d '{"brightness":40}'
```

_Listing 1. Runnable once `ROOM_ID` is set. It changes real lights._

Add `"durationMs":1800000` to take half an hour. The bridge does the fade by itself, so the answer comes at once and the fade goes on if this server stops. The next change to the same lamps ends it. A time above the limit is refused and not shortened.

An `effect` for one lamp goes to the bridge as it is. Send the `brightness` with it, or the lamp jumps to the effect's own level, which was 33 percent for `candle` and 100 percent for `fire` on one bulb. The room route does that for you, and turns the lamps on. An effect that the lamp, or every lamp of the room, does not have is refused, and nothing changes.

If a light pattern runs on any of these lamps, it ends first.

## Scenes

The scenes themselves are in the house. These routes play them.

| Request | Effect |
| --- | --- |
| `POST /api/scenes/:id/recall` | Plays the scene. The body can be empty |
| The same with `{"dynamic": true}` | The bridge moves the lamps through the scene's palette. It keeps moving after this server stops |
| Either one with `durationMs` | The lamps take that long to get to the scene, with the limit from Table 5 |
| `GET /api/scenes/:id/thumb?sig=...` | The 3D preview. Use `thumbUrl` from the house as it is |

_Table 6. Scene routes. The answer to a recall also names the `scene` and its `room`._

The first request for a preview waits while Blender renders it. Afterwards it comes from disk, and a browser may keep it forever, because a changed scene gets a new address.

## Spaces

A [Space](../spaces/README.md) sets several rooms.

| Request | Effect |
| --- | --- |
| `GET /api/spaces` | Lists them. `canUndoSpace` is `{title}` of the Space that can be undone, or `null` |
| `POST /api/spaces` with `{title, current: true}` | Saves the house as it is now |
| `POST /api/spaces` with `{id?, title, detail?, actions}` | Creates one, or replaces the one with that `id` |
| `POST /api/spaces/:id` | Remembers every light, then applies the Space |
| `POST /api/spaces/undo` | Puts every light back to how it was before the last Space |
| `DELETE /api/spaces/:id` | Deletes it. A preset is refused |

_Table 7. Space routes. If `detail` is left out, the server writes one from the actions._

Send `actions` or `current`, not both. A room that no longer exists gives a warning, and the rest of the Space still applies.

The server remembers [one undo](../spaces/README.md#put-it-back), in memory. With nothing to undo, the answer is a 400 with `nothing to undo`, and a running effect goes on. A light that does not go back is in `warnings`, and the undo is used up. If the bridge stops answering, the request fails and you can send it again.

## Effects, commands and signals

Effects start and return at once, and end by themselves. A write, a scene or a Space that uses one of an effect's lamps ends it first, and a [light pattern](#light-patterns) likewise.

| Request | Effect |
| --- | --- |
| `POST /api/animations` with `{room, animation}` | Starts `breathe`, `chase`, `ember`, `tide` or `aurora`. `room` is a name or an ID |
| `POST /api/animations/stop` | Stops it, waits until the lamps are back, and returns the house |
| `POST /api/command` with `{text}` | Runs one sentence of up to 240 characters |
| `POST /api/signal` with `{target, color?, pulses?, style?}` | Blinks a lamp, a room or a zone, puts it back, then answers |

_Table 8. Effect, command and signal routes. Starting an effect ends a running pattern._

The answer to a start names what is running:

```json
{"ok":true,"room":"Kitchen","animation":"tide","status":"started","activeAnimation":{"roomId":"kitchen","room":"Kitchen","animation":"tide"}}
```

_Listing 2. Observed with a made-up house. A real `roomId` is a long bridge ID._

The [command line page](../cli/README.md#sentences-it-understands) lists the sentences.

A signal takes the values in [signal with a lamp](../scenes-and-effects/README.md#signal-with-a-lamp), and a color can also be `{"x": 0..1, "y": 0..1}`. The answer comes after a few seconds, or later if other signals have the lamp:

```json
{"ok":true,"target":"Floor lamp","lamps":["Floor lamp"],"status":"done","warnings":[]}
```

_Listing 3. Observed with a made-up house. `lamps` names the ones that blinked, which leaves out plugs._

The `status` is `cancelled` if something else took the lamp. That is not an error, so the code is `200` then too.

## Light patterns

A stage is a set of lamps that a [pattern](../light-patterns/README.md) can cross: an area, a room or a zone.

| Request | Effect |
| --- | --- |
| `GET /api/spatial` | Lists the `stages` with their dots and mode, and the `running` pattern or null |
| `POST /api/spatial/start` with `{stage, shader, speed?, intensity?}` | Starts a pattern, or changes the one on that stage |
| `POST /api/spatial/stop` | Stops it, waits until the lamps are back, and returns the house |
| `PUT /api/floorplan/:id` with `{points: {"dot ID": {x, y}}}` | Moves dots |
| `DELETE /api/floorplan/:id` | Puts the dots back to where they started |

_Table 9. Pattern routes. `shader` is `wave`, `plasma`, `storm` or `aurora_spatial`, the name or ID of a saved recipe, or a whole recipe, `speed` is 0.25 to 2, and `intensity` is 0 to 1._

Both axes run from -1 to 1, and `y` is 1 at the front of the room. Speed and intensity are 1 if you leave them out.

### Recipes

A [recipe](../light-patterns/README.md#what-a-recipe-can-hold) is a pattern as data. No request in this table changes a lamp.

| Request | Effect |
| --- | --- |
| `GET /api/patterns` | Lists the saved recipes as `patterns` |
| `POST /api/patterns` with a recipe | Saves it, and returns it as `pattern` with the whole list. A known `id` replaces that recipe |
| `POST /api/patterns/preview` with a recipe | Shows it on every open page, and returns the `recipe` with its `id` and the number of `pages` |
| `DELETE /api/patterns/:id` | Deletes it, and returns it with the list that is left |

_Table 10. Recipe routes. A recipe outside the limits, or one that could flash too often, is refused with `400` and a reason._

If `POST /api/spatial/start` refuses a whole recipe with only `Invalid input`, send the recipe to the preview route, which says which part is wrong.

## Entertainment

These routes hold plain colors on an area. Read [entertainment streaming](../entertainment/README.md) before you use them, because a start takes over the lamps.

| Request | Effect |
| --- | --- |
| `GET /api/entertainment` | Lists the areas with their channels, and the running `stream` or null |
| `POST /api/entertainment/start` with `{area, channels?}` | Starts a stream. A channel without a color is black |
| `POST /api/entertainment/stop` | Ends the stream |

_Table 11. Entertainment routes. A channel is `{channelId, r, g, b}` with levels from 0 to 65535._

A stop also ends a light pattern, if that is what is streaming. The answer then has the `warnings` of its lamps.

## Live events

`GET /api/events` is a stream of Server-Sent Events.

| Event | When | Data |
| --- | --- | --- |
| `house` | On connect, and when rooms, lights or scenes are added, removed or edited | The whole house |
| `patch` | When something changes, at most every 100 ms | `revision`, and only the changed `lights` and `scenes` |
| `animation` | An effect starts or ends | `activeAnimation` |
| `spatial` | A pattern starts, changes or ends | `activeSpatial` |
| `pattern_preview` | Somebody shows a recipe | `recipe` |
| `patterns` | A recipe is saved or deleted | `patterns`, the whole list |

_Table 12. Events. A comment line every 25 seconds keeps an idle connection open._

Watch it with `curl -N http://127.0.0.1:4527/api/events` and flip a wall switch. A client that falls 64 messages behind is cut off, and starts from a whole house when it reconnects. The [test plan](test-plan.md) links the routes to tests.
