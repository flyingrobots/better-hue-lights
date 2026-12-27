---
title: Scenes and effects
summary: Try, apply, fade, pin and animate Hue scenes, run room effects and the effects of the bulbs, and signal with a lamp.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Scenes and effects

A scene is a fixed look that you made in the Hue app. An effect moves the lamps for about 22 seconds and then puts them back. Both are on the Scenes tab of a room or a zone. A [bulb effect](#run-a-bulb-effect), such as candle, runs inside the bulb until you end it. A [signal](#signal-with-a-lamp) is a short blink that a script or an agent asks for.

## Try a scene

Tap a card and the room changes at once, so you judge the light and not the picture. A bar at the bottom then asks what to do.

1. Tap a scene card. The bar says `Previewing` and the scene's name.
2. Tap more cards if you like. The light you started from is still remembered.
3. Choose **Apply** to keep the scene, or **Cancel** to put every lamp back.

Opening another room or screen cancels the preview first. Closing the browser tab does not, so the previewed scene then stays on.

## Fade to a scene

The **Fade** list in the same bar makes Apply slow: 5 seconds, or 1, 10 or 30 minutes. `Instant` keeps the light that you see.

The preview has put the scene on the lamps already, so a fade needs a start. When you choose Apply, the lamps jump back to the light from before the preview, and then go to the scene over the time you chose. The list is on `Instant` again for the next preview.

The bridge does the fade by itself, so you can close the page and this server can stop. For any other time up to 100 minutes, use a [sentence](../cli/README.md#fade-over-minutes), the [HTTP API](../http-api/README.md#lights-and-rooms) or an [agent](../mcp/README.md#tools).

There is no button to stop a fade, but the next change to the same lamps ends it. An effect, a light pattern or a signal ends it too. Afterwards the lamps go back to the light that the bridge reported when it began, and the fade does not go on.

## Read a scene card

The picture is a 3D render of a small studio, lit by the scene's own colors and brightness. The bar under it shows how much light each color gives, and the numbers give the three largest shares. The last line is the scene's overall brightness.

Renders are made by Blender on the server and kept in the config folder, so each one is made only once. A scene that changes in the Hue app gets a new render.

## Pin and filter

The star pins a scene to the top of its room. A room with more than eight scenes also has a name filter and a **Pinned** button that hides the rest.

Pins belong to the browser, so they do not travel from your phone to your laptop. The filter empties when you switch rooms.

## Play a scene dynamically

A scene with two or more palette colors has **Play Dynamic**. The bridge then moves the lamps through the palette by itself, even if this server stops. The card shows Dynamic while it moves, and **Stop** recalls the scene normally.

Some scenes were saved in the Hue app to move by themselves. They start moving on a normal recall too, so Stop may not hold them still.

## Run an effect

Five effects are built in, and they work in any room or zone that has a lamp.

| Effect | What the lamps do |
| --- | --- |
| `breathe` | All go dim and bright together |
| `chase` | One bright lamp moves through the room, and the others stay low |
| `ember` | Neighbors take turns between two warm whites |
| `tide` | Brightness rises and falls from lamp to lamp |
| `aurora` | Greens and warm tones pass along the lamps. White lamps shift warmth instead |

_Table 1. The effects. For patterns that know where each lamp is, use [light patterns](../light-patterns/README.md)._

An effect turns every lamp in the room on. One runs at a time, for 24 steps of about 900 ms, then the lamps go back to how they were, including the ones that were off. **Stop** ends it early. If you start a second effect, it waits for the first one's lamps, and Stop then returns to the light before both. If a lamp does not go back, the others still do, and the page says what went wrong.

An effect also ends when you change one of its lamps, its room or a zone that shares a lamp, or when you play a scene there, apply a Space or start a light pattern. The lamps go back first, and then your change follows and stays. A change in another room leaves the effect running.

The page shows and stops every effect that runs in this server. That includes one from an [AI agent](../mcp/README.md) or the [command line](../cli/README.md), if they found the server. If they did not, the effect runs in their own process, and the page does not know about it.

## Run a bulb effect

Many Hue bulbs have effects of their own, such as Candle, Fire, Prism, Sparkle, Opal and Glisten. Here a bulb effect is one of those. It runs inside the bulb, so it goes on when this server stops, and it costs the bridge one write for each lamp.

The **Bulb effects** row on the Scenes tab starts one on every lamp of the room that has it. The **Effects** row on a card in the Lights tab does the same for one lamp. Both offer only what the lamps report, and the row is missing where no lamp has any. The amber chip is the one that runs. In a room, that means that every lamp that has the effect and answers is running it.

- A lamp that is off comes on, and each lamp keeps its brightness.
- Brightness and the power switch leave the effect running. A lamp that you switch off goes on with it when it comes back on.
- A new color or white ends it.
- **Off** ends it too. The lamp stays on, in the last color of the effect.

A room effect, a light pattern or a signal takes the lamp over for a while and then gives the bulb effect back. So do Cancel after a preview, the room's switch and the undo of a Space. A Space that you save does not keep a bulb effect, only the light.

## Signal with a lamp

A signal blinks a lamp to tell you something, such as that a build failed or an agent waits for you, and then gives you your light back. There is no button for it. Use `signal` on the [command line](../cli/README.md#signal), the MCP tool [`signal_lamp`](../mcp/README.md#tools) or [`POST /api/signal`](../http-api/README.md#effects-commands-and-signals).

| Choice | Values |
| --- | --- |
| Target | A lamp, a room or a zone. One lamp disturbs less than a room |
| Color | `amber`, `green`, `red`, `blue` or CIE xy. A lamp without color only changes its brightness |
| Pulses | 1 to 4. Two if you leave it out |
| Style | `breathe` goes up in half a second and down in half a second. `pulse` jumps up and stays there for less than half a second |

_Table 2. What a signal can be. No signal flashes more than three times in a second._

The lamps go back to how they were, and a lamp that was off is off again. Signals on the same lamp take turns, and up to eight can run or wait. While a lamp signals, the page and the API show it as it was, so a Space that you save in that moment has your light and not the signal.

Your own changes come first. If you change a signaling lamp on the page, or play a scene or a Space on it, the signal ends at once and your change is the last thing the lamp gets. A signal never interrupts an effect, a pattern or a stream. It is refused with the reason, and so is a signal on a plug or on a lamp that does not answer.

> [!NOTE]
> A change from the Hue app or a wall switch does not end a signal. The lamp goes back to the light from before the signal, a few seconds later at most, unless more signals wait.

The [test plan](test-plan.md) links these rules to tests.
