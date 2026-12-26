---
title: Scenes and effects test plan
summary: Trace each promise about scenes and effects to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Scenes and effects test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| SE-01 | Several scenes are tried, then Cancel | The light before the first one returns | [cancelling puts back the light from before the first of several previews](../../../test/scene-previews.test.ts) | Covered |
| SE-02 | Apply | The previewed scene stays | [applying keeps the scene and sends nothing more](../../../test/scene-previews.test.ts) | Covered |
| SE-03 | The server refuses a scene | The room goes back, and no preview is shown | [a scene the server refuses is not shown as previewed, and the room goes back](../../../test/scene-previews.test.ts) | Covered |
| SE-04 | A lamp was off before the preview | It is off again | [restores an off light without turning it back on](../../../test/scene-audition.test.ts) | Covered |
| SE-05 | Another app ends or starts a scene | The Active mark follows, but a preview is left alone | [a scene started elsewhere becomes the active one](../../../test/live-house.test.ts) and [an uncommitted preview is left alone](../../../test/live-house.test.ts) | Covered |
| SE-06 | A scene is pinned | It moves to the top of its own room only | [pins it in its own room only](../../../test/scene-pins.test.ts) and [puts pinned scenes first and keeps the room's order in both groups](../../../test/scene-pins.test.ts) | Covered |
| SE-07 | The name filter | Any part of the name, in any case | [matches part of the name in any case, ignoring spaces around it](../../../test/scene-pins.test.ts) | Covered |
| SE-08 | A dynamic recall during an effect | The effect ends first | [playing a scene dynamically first ends the effect running in its room](../../../test/web-api.test.ts) | Covered |
| SE-09 | Any other change to an effect's lamps | The effect ends first, and the change stays | [%s ends the effect first, and lasts](../../../test/web-api.test.ts) | Covered |
| SE-10 | A change in another room during an effect | The effect keeps running | [%s leaves the effect running](../../../test/web-api.test.ts) | Covered |
| SE-11 | An effect starts during a light pattern | The light from before the pattern returns | [%s that ends a pattern gives back the light from before the pattern](../../../test/web-api.test.ts) | Covered |
| SE-12 | A scene's color shares | Weighted by brightness, and they add up to 100 | [weights clustered action colors by active brightness and sums to 100](../../../test/scene-allocation.test.ts) | Covered |
| SE-13 | Two requests for one missing preview | One render | [renders a missing thumbnail once for overlapping requests](../../../test/scene-thumb-cache.test.ts) | Covered |
| SE-14 | A scene's colors or brightness change | It gets a new preview, but a new name does not | [changes when a cluster weight or the scene brightness changes](../../../test/scene-thumb-cache.test.ts) and [stays the same when only the scene name changes](../../../test/scene-thumb-cache.test.ts) | Covered |
| SE-15 | An effect ends | Every lamp gets its white or color back | [%s gives every lamp its white or color back](../../../test/control.test.ts) | Covered |
| SE-16 | One effect replaces another, then Stop | The light before both returns | [switching effects waits for the first to end, and Stop goes back to the light before both](../../../test/control.test.ts) | Covered |
| SE-17 | Stop is pressed while another change waits for its answer | The effect ends at once | [works while a write to the same lamps has no answer yet](../../../test/moving-light.test.ts) and [works while a color is dragged](../../../test/moving-light.test.ts) | Covered |
| SE-18 | The server cannot stop the effect | The page says so, and Stop can be pressed again | [says so when the server refuses, and can be pressed again](../../../test/moving-light.test.ts) | Covered |
| SE-19 | The bridge stops answering | The effect ends and the server keeps running | [a bridge that stops answering ends the effect without an unhandled error](../../../test/control.test.ts) | Covered |

_Table 1. Scenes and effects. The rule behind most rows is that Cancel and Stop give you back exactly what you had._

How a render or an effect looks is a matter for your eyes. The tests check which colors are sent and not whether they are beautiful. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
