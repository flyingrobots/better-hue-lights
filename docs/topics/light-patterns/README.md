---
title: Light patterns
summary: Place lamps on the Floorplan and move a wave, plasma, storm or aurora across them.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Light patterns

A light pattern is a moving picture, and each lamp shows the color at its own place. The Floorplan screen is where you put the lamps in place and start one.

![The Floorplan page: five lamps on a colored canvas seen from above, four pattern buttons, speed and intensity bars, and Stop.](../../images/floorplan.webp)

_Figure 1. Plasma running on five lamps. The canvas shows what is on the lamps now. Before Start it is only a preview._

Everything on this page happens on that one screen.

## Start a pattern

> [!WARNING]
> Storm flashes. It stays at or below three flashes a second at every speed, but do not use it around anyone with photosensitive epilepsy.

The lamps do not change until you choose Start.

1. Choose the lamps: an entertainment area, a room or a zone.
2. Drag each dot to where that lamp is. The top is the front of the room. With the keyboard, focus a dot and use the arrow keys.
3. Choose a pattern, a speed and an intensity.
4. Choose **Start**. You can still change everything while it runs.

**Stop** puts every lamp back to how it was, including the ones that were off.

## The patterns

Each pattern is a function of place and time, so where you put a dot decides what its lamp does.

| Pattern | What moves |
| --- | --- |
| Wave | A band of color crosses from left to right, each in the next color |
| Plasma | Four waves of different length and direction add up to slow, folding colors |
| Storm | A dim indigo sky, with lightning that is brightest near where it strikes |
| Aurora | Green, teal and violet bands drift sideways |

_Table 1. The patterns. Speed runs from 0.25 to 2, and intensity from 0, which is black, to 1._

Lamps in a line from front to back change together in Wave and Aurora, so spread the dots from left to right to see the motion.

## How the colors reach the lamps

The screen says which of two ways it uses, because the difference is easy to see.

| Mode | When | What you see |
| --- | --- | --- |
| `stream` | An entertainment area, or a room or zone with exactly the same dimmable lamps as an area | Smooth. Every lamp changes 50 times a second |
| `writes` | Any other room or zone | Slower. One lamp at a time, at most ten changes a second, with fades between them |

_Table 2. The two modes. With `writes`, five lamps each change about twice a second._

To get `stream` for a room, make an entertainment area in the Hue app with exactly that room's lamps. An area that also covers another room is not used, because the pattern would change that room too.

## What ends a pattern

One pattern runs at a time, until you stop it. It also ends, and puts its lamps back, when you change one of its lamps from the page, or start an effect, a Space or a plain stream. Stopping the server normally does the same, and waits up to four seconds for the bridge.

If another app takes over the stream, the pattern ends and that app keeps the lamps. The [command line and the MCP tools](../architecture/README.md#who-may-use-a-lamp) end a pattern like the page does, as long as they find this server.

## Where positions are kept

An area's dots start where the Hue app has them. The bridge has no positions for a room or a zone, so those dots start in two rows. Dots you move are kept in `~/.config/better-hue-lights/floorplan.json` on the server, and **Reset places** forgets them.

The positions in the Hue app never change. The [HTTP API](../http-api/README.md#light-patterns) has the routes, and the [test plan](test-plan.md) the checks.
