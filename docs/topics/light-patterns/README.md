---
title: Light patterns
summary: Place lamps on the Floorplan, move a pattern across them, and get new patterns from an AI agent.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Light patterns

A light pattern is a moving picture, and each lamp shows the color at its own place. The Floorplan screen is where you put the lamps in place and start one.

![The Floorplan page: five lamps on a colored canvas seen from above, four pattern buttons, speed and intensity bars, and Stop.](../../images/floorplan.webp)

_Figure 1. Plasma running on five lamps. The canvas shows what is on the lamps now. Before Start it is only a preview._

You can start one of the four built-in patterns, or describe your own to an AI agent.

## Start a pattern

> [!WARNING]
> Storm flashes. It stays at or below three flashes a second at every speed, but do not use it around anyone with photosensitive epilepsy.

The lamps do not change until you choose Start.

1. Choose the lamps: an entertainment area, a room or a zone.
2. Drag each dot to where that lamp is. The top is the front of the room. With the keyboard, focus a dot and use the arrow keys.
3. Choose a pattern, a speed and an intensity.
4. Choose **Start**. You can still change everything while it runs.

**Stop** puts every lamp back to how it was, including the ones that were off.

## The built-in patterns

Each pattern is a function of place and time, so where you put a dot decides what its lamp does.

| Pattern | What moves |
| --- | --- |
| Wave | A band of color crosses from left to right, each in the next color |
| Plasma | Four waves of different length and direction add up to slow, folding colors |
| Storm | A dim indigo sky, with lightning that is brightest near where it strikes |
| Aurora | Green, teal and violet bands drift sideways |

_Table 1. The built-in patterns. Speed runs from 0.25 to 2, and intensity from 0, which is black, to 1._

Lamps in a line from front to back change together in Wave and Aurora, so spread the dots from left to right to see the motion.

## Patterns from an agent

Describe a pattern to an agent that is [connected over MCP](../mcp/README.md), for example "slow embers drifting toward the window". The agent sends a recipe, and every open page shows it at once. No lamp changes until you say so.

![A preview on the Floorplan page: warm spots on a dark canvas, and below it a card with a robot, the name Slow embers, and the buttons Start, Save and Dismiss.](../../images/pattern-preview.webp)

_Figure 2. A preview from an agent. The robot marks everything that an agent made, here and in the list of patterns._

- **Start** moves it across the lamps you chose. It works without saving.
- **Save** puts it in the list next to the built-in patterns, for every device.
- **Dismiss** takes it off the page.

If you are on another screen, a pill at the top says that a pattern is ready to look at. A page that is closed or asleep when the agent sends it does not get it later, so ask the agent to send it again. To delete a saved pattern, tap the bin on its card twice.

## What a recipe can hold

A recipe is a base color with one to three moving layers on top. The layers add up, and where that is more than a lamp can give, the color keeps its hue.

| Layer | What it looks like | What can be set |
| --- | --- | --- |
| `drift` | Bands of color cross the room | 2 to 4 `colors`, `angleDeg`, `wavelength` (0.5 to 6), `speed` (0.05 to 1.5) |
| `radial` | Rings of color grow from a center | 2 to 4 `colors`, `center`, `speed` (0.05 to 1.5) |
| `embers` | Soft spots glow for four seconds, drift and go out | `color`, `angleDeg`, `rate` (0.1 to 1.5 a second), `size` (0.15 to 1) |
| `breathe` | The whole room at once, slowly up and down | `color`, `periodSec` (2 to 20) |

_Table 2. The layers. Each also has a `weight` from 0 to 1, which is how much of it is added._

The room is 2 across in both directions. An angle of 0 is right, 90 is the front of the room, 180 is left and 270 is the back. A color is `{r, g, b}` from 0 to 1. This recipe is the one in Figure 2:

```json
{
  "name": "Slow embers",
  "detail": "Warm spots that drift toward the window",
  "base": { "r": 1, "g": 0.3, "b": 0.05, "level": 0.1 },
  "layers": [
    { "kind": "embers", "color": { "r": 1, "g": 0.35, "b": 0.05 }, "angleDeg": 270, "rate": 0.8, "size": 0.45, "weight": 0.9 }
  ]
}
```

_Listing 1. A recipe with one layer. `detail` can be left out, and each saved name can be used once._

Every limit is written down once, in [`spec/recipe.graphql`](../../../spec/recipe.graphql). [Development](../../workflows/development/README.md#change-what-a-recipe-can-hold) says how to change one. There is no editor on the page, because recipes come from an agent or the [HTTP API](../http-api/README.md#recipes).

## The flash limit

Fast flashing light can cause a seizure, so a recipe that could flash more than three times in any second is refused. It is then not shown, saved or started, and the error says what to change. The limit follows [WCAG 2.3.1](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html).

The server plays 30 seconds of the recipe at double speed, 50 times a second, in 25 places of the room. A rise of more than 0.08 counts as a flash, in the brightness or in one color, where 1 is full. More than three sudden jumps in brightness in a second are refused as well. A recipe from an edited file is checked again when it starts.

This is a check of the numbers and not a medical test. It does not know how your lamps look or how large they appear to you, so take the same care as with Storm.

## How the colors reach the lamps

The screen says which of two ways it uses, because the difference is easy to see.

| Mode | When | What you see |
| --- | --- | --- |
| `stream` | An entertainment area, or a room or zone with exactly the same dimmable lamps as an area | Smooth. Every lamp changes 50 times a second |
| `writes` | Any other room or zone | Slower. One lamp at a time, at most ten changes a second, with fades between them |

_Table 3. The two modes. With `writes`, five lamps each change about twice a second._

To get `stream` for a room, make an entertainment area in the Hue app with exactly that room's lamps. An area that also covers another room is not used, because the pattern would change that room too.

## What ends a pattern

One pattern runs at a time, until you stop it. It also ends, and puts its lamps back, when you change one of its lamps from the page, or start an effect, a Space or a plain stream. Stopping the server normally does the same, and waits up to four seconds for the bridge.

If another app takes over the stream, the pattern ends and that app keeps the lamps. The [command line and the MCP tools](../architecture/README.md#who-may-use-a-lamp) end a pattern like the page does, as long as they find this server.

## Where positions and patterns are kept

An area's dots start where the Hue app has them. The bridge has no positions for a room or a zone, so those dots start in two rows. Dots you move are kept in `~/.config/better-hue-lights/floorplan.json` on the server, and **Reset places** forgets them.

Saved patterns are in `patterns.json` in the same folder, 100 at most, so every device lists the same ones. A pattern that is running goes on when you delete it.

The positions in the Hue app never change. The [HTTP API](../http-api/README.md#light-patterns) has the routes, and the [test plan](test-plan.md) the checks.
