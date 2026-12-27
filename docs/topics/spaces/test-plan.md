---
title: Spaces test plan
summary: Trace each promise about Spaces to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Spaces test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| SP-01 | Awake and All off | One write to the home group | [awake writes the home grouped light once](../../../test/space-mode.test.ts) and [off writes the home grouped light once](../../../test/space-mode.test.ts) | Covered |
| SP-02 | Sleep | The bathroom at 20 percent, every other room off | [sleep dims the bathroom group and turns every other room group off](../../../test/space-mode.test.ts) | Covered |
| SP-03 | No room called Bathroom | No Sleep preset | [a house without a bathroom has no Sleep preset](../../../test/space-mode.test.ts) | Covered |
| SP-04 | A room that the Space does not name | Left alone | [leaves rooms it does not name alone](../../../test/space-mode.test.ts) | Covered |
| SP-05 | A room and a home action | The room's own action wins | [a room action wins over the home action in either order](../../../test/space-mode.test.ts) | Covered |
| SP-06 | A room that is gone | It is reported, and the rest applies | [a room that is gone is reported and the rest still applies](../../../test/space-mode.test.ts) | Covered |
| SP-07 | The house is saved | Power, average lit brightness, and white or color | [keeps each room's power, average lit brightness, and white](../../../test/space-mode.test.ts) and [keeps a room's color](../../../test/space-mode.test.ts) | Covered |
| SP-08 | Two saves at once | Both are kept | [saves made at the same time are all kept](../../../test/space-mode.test.ts) | Covered |
| SP-09 | A preset is deleted | Refused | [deletes a custom space but not a preset](../../../test/space-mode.test.ts) | Covered |
| SP-10 | A house with zones | Zones play no part | [plan, save, and describe rooms only, so no light is written twice](../../../test/space-mode.test.ts) | Covered |
| SP-11 | The house matches a Space | Active, within the bridge's rounding | [matches when every named room agrees, allowing for the bridge's rounding](../../../test/spaces.test.ts) | Covered |
| SP-12 | Sleep is moved to another room | The rest of the house stays off | [moving Sleep to another room keeps the rest of the house off](../../../test/spaces.test.ts) | Covered |
| SP-13 | `spaces.json` is written | Private, with no half-written file | [reads back what it wrote, private and with no temporary file left](../../../test/space-mode.test.ts) | Covered |
| SP-14 | A Space is undone | Every lamp has its power, brightness, and color or white from before, also one that was off | [puts the whole house back after %s: power, brightness, color and white](../../../test/web-api.test.ts) and [remembers what the bridge says now, and not an older reading](../../../test/web-api.test.ts) | Covered |
| SP-15 | Undo, and nothing to undo | Refused. Nothing is written and an effect goes on | [is offered by name after a space, once, and with nothing to undo it is refused and writes nothing](../../../test/web-api.test.ts) and [with nothing to undo leaves an effect running](../../../test/web-api.test.ts) | Covered |
| SP-16 | A Space or its undo meets an effect or a pattern | It ends, and the lamps from before it are the ones remembered | [a space that ends %s remembers the lamps from before it](../../../test/web-api.test.ts) and [ends %s that was started since](../../../test/web-api.test.ts) | Covered |
| SP-17 | The same Space is tapped twice | The house from before the first tap is kept | [a second tap on the same space keeps the house from before the first, whatever a silent lamp says](../../../test/web-api.test.ts) and [a space the bridge takes only in part, and that is then %s, can be undone](../../../test/web-api.test.ts) | Covered |
| SP-18 | Another Space is applied | It is the one that is undone, and there is no second step back | [another space is the one that is undone, even when it changes nothing](../../../test/web-api.test.ts) and [goes back one space, and not two](../../../test/web-api.test.ts) | Covered |
| SP-19 | A lamp or the bridge fails during an undo | One lamp is reported and the others go back. Without the bridge, the undo stays | [one lamp that refuses is reported, and the others still go back](../../../test/web-api.test.ts) and [stays on offer when the bridge does not answer, so it can be tried again](../../../test/web-api.test.ts) | Covered |
| SP-20 | Undo is pressed on the page | The old house shows at once, and both offers go. If it waits or fails, they stay | [pressed in the message shows the old house at once, and takes both offers away](../../../test/space-list.test.ts) and [stays in reach while another change is under way](../../../test/space-list.test.ts) and [stays in reach when it fails, and the failure is told](../../../test/space-list.test.ts) | Covered |

_Table 1. Spaces. A Space never writes one lamp twice, and never touches a room it does not name._

Applying a Space to a whole real house is not part of the checks, because it would change every light in it. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
