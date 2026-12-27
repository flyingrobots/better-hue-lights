---
title: The web app
summary: Every screen of the page, with its controls, keys and states.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# The web app

The page has four screens: Spaces, Rooms, Floorplan and Settings. It works on a phone and on a desktop, in light and dark, and it follows the bridge by itself.

On this page: [Rooms](#rooms) · [Zones](#zones) · [Lights](#lights) · [Color and white](#color-and-white) · [Settings](#settings) · [On a phone](#on-a-phone) · [Keys](#keys) · [States and messages](#states-and-messages) · [What the browser remembers](#what-the-browser-remembers)

## Rooms

Rooms shows one room at a time. The list on the left switches rooms, and each row has its own power switch, so you can turn a room off without opening it.

![The Rooms page with the Scenes tab open: a room list, a header with power and brightness, six scene cards, and two rows of effects.](../../images/rooms-scenes.webp)

_Figure 1. The Scenes tab. The amber border and the word Active mark the scene that is on now. The dot on the gear means that a light needs attention._

The header sets the whole room: power, brightness, and **Temp / Color**. Turning a room off remembers how each lamp was, and turning it on again puts them back. Two tabs follow. [Scenes and effects](../scenes-and-effects/README.md) describes the first, and [Lights](#lights) the second.

A room change is one write to the room's group. It leaves dark lamps dark, unless every lamp in the room is off, in which case it turns the room on.

## Zones

Hue zones come after the rooms and work the same way. A zone has a Zone tag, and each of its lamps also shows its room.

Zones overlap rooms. While a zone is being written, the controls of every room that shares a lamp with it wait until the write is done.

## Lights

The Lights tab has one card per lamp. A card shows only what the bridge says that lamp can do.

![The Lights tab: cards for four color lamps, each with a power switch, a brightness bar, a Color or White choice, hue and vividness bars, and a row of effects.](../../images/rooms-lights.webp)

_Figure 2. The Lights tab. Each brightness bar has the color of its lamp, and the text next to the name says Color or gives the white in kelvin._

The bridge reports a capability for each lamp, and the card follows it.

| Capability | Example | The card shows |
| --- | --- | --- |
| `switch` | A plug | Power |
| `dimmable` | A white bulb | Power and brightness |
| `white_ambiance` | A tunable white bulb | Those, and a warm-to-cool bar |
| `color` | A color bulb | Those, and the color picker |
| `gradient` | A light strip with segments | The same as `color`. One color fills the whole strip |

_Table 1. Lamp capabilities. Each one adds to the one above it._

The brightness bar of a lamp that is off cannot be moved. Turn the lamp on first.

A lamp with effects of its own also has a row of them, with the running one in amber and an **Off** chip. [Run a bulb effect](../scenes-and-effects/README.md#run-a-bulb-effect) says what ends one.

## Color and white

The picker keeps the two apart, because a lamp is in one mode or the other. **White** has a warm-to-cool bar with stops named Candle, Warm, Neutral and Daylight. **Color** has three styles, and your choice applies to every picker.

| Style | How it works |
| --- | --- |
| Sliders | One bar for hue, one for vividness |
| 2D Pad | Hue across, vividness up. A swipe on the pad picks a color and does not scroll the page |
| Swatches | Sixteen colors, one tap each |

_Table 2. Picker styles. All three work with the arrow keys or Tab and Enter as well as by touch._

The bars show what the lamp can really make. A color outside its range moves to the closest one inside, so the cyan part of the bar looks white for an older bulb. While you drag, the page sends at most one change every 150 ms and always sends the value you let go on.

## Settings

Settings, behind the gear, says which lights are not answering, which ones dropped off lately, and holds the theme.

![Settings: a warning that one light is not answering Zigbee, then Lamp health with four lamps and their tags, then Light, Dark and System buttons, then Refresh and Command.](../../images/settings.webp)

_Figure 3. Settings with one silent lamp and Lamp health open. The bridge keeps the last state it was asked for, so a lamp without power can still look "on" everywhere else._

**Refresh** reads the whole bridge again. You rarely need it, because changes arrive by themselves. **Command** opens a box for a typed sentence, such as `turn the kitchen off`. The [command line page](../cli/README.md#sentences-it-understands) lists what it understands.

### Lamp health

**Lamp health (7d)** lists every lamp that lost the bridge in the last seven days. A press on its title opens it. Each lamp has the number of drops, the time it was away, its last change and a tag.

| Tag | It means | What to do |
| --- | --- | --- |
| Flaky signal | Three or more short gaps, and more short ones than long ones. A short gap is under two hours | Move the lamp closer to another Hue lamp or to the bridge, or try another bulb |
| Wall switch | At least one gap of two hours or more, and no flaky signal | Leave the wall switch on |
| No pattern yet | One or two short gaps | Wait. Anybody may switch a lamp off for a moment |

_Table 3. Tags. They are a guess from the times alone, because the bridge does not say why a lamp is silent._

The guess has a limit: a lamp that is often switched off at the wall for less than two hours looks flaky. The server has to run to see a drop. What changed while it was stopped is dated when it starts again. The list begins empty, so give it a few days.

## On a phone

The room list becomes a bar that scrolls sideways, and the effects move above the scenes.

![The Rooms page on a phone: a sideways room bar, the room header, effect buttons, and two scene cards per row.](../../images/phone.webp)

_Figure 4. The same room at 390 points wide. The controls are the same as on a desktop, only stacked._

To give it an icon on an iPhone, open the page in Safari, then choose **Share** and **Add to Home Screen**. The page then opens without browser controls. It still needs a connection to your server.

## Keys

Keys work when you are not typing in a field.

| Key | What it does |
| --- | --- |
| `1` `2` `3` `4` | Open Spaces, Rooms, Settings or Floorplan |
| `j` or `↓`, `k` or `↑` | Next or previous room, on Rooms |
| `Esc` | Cancels a scene preview. With no preview, opens or closes the command box |
| `Enter` | Applies a scene preview with the chosen fade, unless a button or a list has the focus |

_Table 4. Keys. In the scene filter, `Esc` empties the filter, and in a dialog it closes the dialog._

Every control can also be reached with Tab. Switching rooms with `j` and `k` moves the focus to that room in the list.

## States and messages

Each state says what is going on in words, not only with a color.

| You see | It means |
| --- | --- |
| `Reading the bridge` | The first read has not finished |
| `Could not read the house`, and no rooms | The first read failed. **Refresh** in Settings tries again |
| `No scenes. Add some to this room in the Hue app.` | The room has none. This app does not create scenes |
| A colored swatch on a scene card and no 3D render | The render failed or Blender is not installed |
| `, not answering` after a lamp's name | The bridge cannot reach that lamp |
| A pill at the top with a name and Stop | An effect or a pattern runs in a room that is not on screen |
| A pill with 🤖, a name and Show | An agent sent a [pattern](../light-patterns/README.md#patterns-from-an-agent). No lamp has changed |
| A short message in the corner | A write failed, or the bridge took it with a warning |
| `Applied` and a Space, with an **Undo** button | The whole house changed. **Undo** [puts it back](../spaces/README.md#put-it-back) |

_Table 5. States. A failed write leaves the page showing what the bridge last said, not what you asked for._

[Troubleshooting](../troubleshooting/README.md) says what to do about each one.

## What the browser remembers

Some choices belong to one browser, so your phone and your laptop can differ: the theme, the selected room, pinned scenes, the picker style, the last pattern settings and how a room was before you turned it off. They are in the browser's local storage under names that start with `better-hue-lights-`.

Spaces, lamp positions and saved patterns are on the server, so every device shares them. The [test plan](test-plan.md) links these rules to tests.
