---
title: Web app test plan
summary: Trace each promise about the web app to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Web app test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| WA-01 | A room is turned off, then on | Each lamp comes back as it was | [stores the room lights when the room is turned off](../../../test/room-power.test.ts) and [returns the saved lights and clears them when the room turns back on](../../../test/room-power.test.ts) | Covered |
| WA-02 | The room's lamps changed since | The old snapshot is not used | [a snapshot fits only the exact lamps it was taken from](../../../test/room-power.test.ts) | Covered |
| WA-03 | A lamp of each kind | The card's controls match what it can do | [a color temperature without a range is not a warmth control](../../../test/house.test.ts) and [a color bulb that reports no gamut has none](../../../test/house.test.ts) | Covered |
| WA-04 | A zone is written | Rooms that share a lamp wait | [a write to a zone keeps the rooms it shares lamps with busy, and the other way round](../../../test/lamp-overlap.test.ts) | Covered |
| WA-05 | A bar is dragged | One write per interval at most, and the last value always goes out | [a drag writes at most once per interval and always sends the newest value](../../../test/live-writer.test.ts) | Covered |
| WA-06 | The bridge reports a drag late | The finished value holds, then the bridge counts again | [covers late echoes, then lets the bridge through](../../../test/live-house.test.ts) | Covered |
| WA-07 | A color that a bulb cannot show | The closest one it can | [moves a point Gamut C can show, and this bulb cannot, to the closest point the bulb can](../../../test/color-picker.test.ts) | Covered |
| WA-08 | A saved picker style | It comes back, and anything else means Sliders | [keeps each style the picker has](../../../test/picker-style.test.ts) and [falls back to sliders for anything else](../../../test/picker-style.test.ts) | Covered |
| WA-09 | Another room is selected | Scenes opens, and the same room keeps its tab | [opens Scenes when the selected room changes](../../../test/room-selection.test.ts) and [keeps the Lights tab when the same room is selected again](../../../test/room-selection.test.ts) | Covered |
| WA-10 | A write fails or warns | A short message without device IDs | [turns silent-light warnings into one short notice](../../../test/warnings.test.ts) and [keeps device ids out of the notice](../../../test/warnings.test.ts) | Covered |
| WA-11 | The page was never built | The server says so | [says when the page was never built](../../../test/app-files.test.ts) | Covered |
| WA-12 | Keys, focus, layout and themes | As the page describes | No test. Check by hand in a browser | Not covered |

_Table 1. The page's rules. The logic behind each control is tested, and the drawing of it is not._

No test opens the page in a browser. After a change to `web/src/App.vue`, look at each screen at phone and desktop width yourself. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
