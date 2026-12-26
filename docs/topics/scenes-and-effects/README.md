---
title: Scenes and effects
summary: Try, apply, pin and animate Hue scenes, and run the five room effects.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Scenes and effects

A scene is a fixed look that you made in the Hue app. An effect moves the lamps for about 22 seconds and then puts them back. Both are on the Scenes tab of a room or a zone.

## Try a scene

Tap a card and the room changes at once, so you judge the light and not the picture. A bar at the bottom then asks what to do.

1. Tap a scene card. The bar says `Previewing` and the scene's name.
2. Tap more cards if you like. The light you started from is still remembered.
3. Choose **Apply** to keep the scene, or **Cancel** to put every lamp back.

Opening another room or screen cancels the preview first. Closing the browser tab does not, so the previewed scene then stays on.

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

The page knows only the effects that this server started. An effect from the [MCP server](../mcp/README.md) runs in another process, so the page neither shows it nor stops it, and a change you make on the page does not end it. The [test plan](test-plan.md) links these rules to tests.
