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
| WA-01 | A room is turned off, then on | Each lamp comes back as it was | [turns the room off and back on to the light it had](../../../test/room-switch.test.ts) | Covered |
| WA-02 | The room's lamps changed since | The old snapshot is not used | [ignores what it remembers when the room's lamps have changed since](../../../test/room-switch.test.ts) | Covered |
| WA-03 | A lamp of each kind | The card's controls match what it can do | [a color temperature without a range is not a warmth control](../../../test/house.test.ts) and [a color bulb that reports no gamut has none](../../../test/house.test.ts) | Covered |
| WA-04 | A zone is written | Rooms that share a lamp wait | [a write to a zone keeps the rooms it shares lamps with busy, and the other way round](../../../test/lamp-overlap.test.ts) | Covered |
| WA-05 | A control is used | The page shows it at once, and goes back if the server refuses it | [shows at once and stays when the server confirms it](../../../test/house-store.test.ts) and [goes back to the confirmed house when the server refuses it, and says so](../../../test/house-store.test.ts) | Covered |
| WA-06 | A second control for the same lamps | It waits for the first, and controls for other lamps do not | [while %s is written, only writes to other lamps may](../../../test/house-store.test.ts) and [a blocked write sends nothing](../../../test/house-store.test.ts) | Covered |
| WA-07 | Answers and live messages arrive in any order | The page ends at the house the server holds | [ends at the house the server holds](../../../test/house-store.test.ts) | Covered |
| WA-08 | A bar is dragged | One write per interval at most, and the last value always goes out | [a drag writes at most once per interval and always sends the newest value](../../../test/live-writer.test.ts) | Covered |
| WA-09 | The bridge reports a drag late | The finished value holds, then the bridge counts again | [covers late echoes, then lets the bridge through](../../../test/live-house.test.ts) | Covered |
| WA-10 | A color that a bulb cannot show | The closest one it can | [moves a point Gamut C can show, and this bulb cannot, to the closest point the bulb can](../../../test/color-picker.test.ts) | Covered |
| WA-11 | A saved picker style | It comes back, and anything else means Sliders | [keeps each style the picker has](../../../test/picker-style.test.ts) and [falls back to sliders for anything else](../../../test/picker-style.test.ts) | Covered |
| WA-12 | Another room is selected | Scenes opens, and the same room keeps its tab | [opens Scenes when the selected room changes](../../../test/room-selection.test.ts) and [keeps the Lights tab when the same room is selected again](../../../test/room-selection.test.ts) | Covered |
| WA-13 | A write fails or warns | A short message without device IDs | [turns silent-light warnings into one short notice](../../../test/warnings.test.ts) and [keeps device ids out of the notice](../../../test/warnings.test.ts) | Covered |
| WA-14 | The bridge warns about a typed command | The same short message | [a typed command shows what the bridge warned about](../../../test/typed-command.test.ts) | Covered |
| WA-15 | The page was never built | The server says so | [says when the page was never built](../../../test/app-files.test.ts) | Covered |
| WA-16 | Keys, focus, layout and themes | As the page describes | No test. Check by hand in a browser | Not covered |
| WA-17 | Lamps with drops in Lamp health | Flaky ones first, then those switched off, most drops first | [lists the lamps with a drop, and one that has been gone all week](../../../test/lamp-health-list.test.ts) and [puts flaky lamps first, then switched-off ones, and the most drops first in each](../../../test/lamp-health-list.test.ts) | Covered |
| WA-18 | A lamp with some pattern of drops | The tag from Table 3 of the page | [that %s](../../../test/health-diary.test.ts) and [counts the drops and adds up the time without the lamp](../../../test/health-diary.test.ts) | Covered |
| WA-19 | A tap on an effect chip | It shows at once, at the lamp's own brightness, and goes back if the server refuses | [starts the effect at the lamp's own level, turns the lamp on, and shows at once](../../../test/bulb-effects.test.ts), [waits for a running server effect to end, and keeps the level from before it](../../../test/bulb-effects.test.ts) and [for a room asks once, and goes back when the server refuses](../../../test/bulb-effects.test.ts) | Covered |

_Table 1. The page's rules. The logic behind each control is tested, and the drawing of it is not._

No test opens the page in a browser. After a change to one of the files in `web/src/components/`, look at each screen at phone and desktop width yourself. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
