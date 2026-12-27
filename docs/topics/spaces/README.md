---
title: Spaces
summary: Set several rooms with one tap, take it back, make your own Spaces and know what a Space can hold.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Spaces

A Space sets several rooms at once. Use one for a moment in the day, such as going to bed, when a Hue scene for one room is too small.

![The Spaces page: cards for Awake, Sleep, All off, Movie night and Dinner, then a Save current card.](../../images/spaces.webp)

_Figure 1. Three presets and two saved Spaces. Each card says in words what it changes and what it leaves alone._

The presets are there from the start, and the rest are yours.

## Apply a Space

Tap a card. The lights change at once, and there is no preview. The card gets an amber border and the word Active while the house matches it, even if you got there with a wall switch.

> [!CAUTION]
> Awake turns on every light in the house, including bedrooms, at full brightness.

The presets are Awake (everything on, full, neutral white), Sleep (the bathroom at 20 percent, everything else off) and All off. Sleep appears only if a room is called Bathroom.

## Put it back

If you tap a Space by accident, choose **Undo** in the message that appears for ten seconds. After that, the same button is below the cards until you use it or apply another Space.

Undo puts every lamp in the house back to its own power, brightness, and color or white, including the lamps that were off. If a lamp does not go back, it says so, and the others still do. It says nothing about a lamp that was not answering in the first place.

Know its limits:

- It goes back one Space. Applying another one replaces what it remembers. A second tap on the same Space does not.
- It restores the whole house to the moment before the Space, so it also reverts what you changed since.
- It ends an effect or a light pattern, and does not start one again. The same goes for a scene that was moving: its lamps keep still.
- The server holds it in memory. A restart forgets it.

## Save your own

Set the rooms the way you like them, then save.

1. Choose **+ Save current** and give it a name of up to 40 characters.
2. To change it later, choose the pencil on its card.
3. For each room, choose **On**, **Off** or **Leave as is**, and a brightness.

You can edit Sleep but not delete it. Awake and All off cannot be changed.

## What a Space can hold

A Space keeps one brightness and one color for each room. A room with several colors, or with only some lamps on, does not come back lamp for lamp. For that, save a scene in the Hue app.

When you save, the brightness is the average of the lit lamps. The color is the average white, or the first colored lamp's color if most lit lamps are colored. Spaces are made of rooms only, because a room and a zone could set one lamp to two different things.

## The file

Spaces are in `~/.config/better-hue-lights/spaces.json` on the server, so every device shows the same ones. The file appears on the first save. You can edit it by hand.

```json
[
  {
    "id": "movie-night",
    "title": "Movie night",
    "detail": "Living room at 25 percent. Kitchen off.",
    "actions": [
      { "roomId": "11111111-2222-4333-8444-555555555555", "on": true, "brightness": 25, "mirek": 400 },
      { "home": true, "on": false }
    ]
  }
]
```

_Listing 1. One Space, illustrative. A `home` action covers every room that has no action of its own, and a room that nothing covers is left alone._

An action names a `roomId` or `"home": true`, never both. It can have `mirek` (153 to 500) or `xy`, not both. If the file is damaged, the server names it in the error and does not overwrite it, so you can repair it. The [HTTP API](../http-api/README.md#spaces) has the routes, and the [test plan](test-plan.md) the checks.
