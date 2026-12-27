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
| SE-15 | An effect is left alone | 24 steps in about 22 seconds, then the lamps go back | [runs its 24 steps, 0.9 seconds apart, and then puts the lamps back by itself](../../../test/effect-engine.test.ts) | Covered |
| SE-16 | An effect ends | Every lamp gets its white or color back | [%s gives every lamp its white or color back](../../../test/effect-engine.test.ts) | Covered |
| SE-17 | One effect replaces another, then Stop | The light before both returns | [waits for the one it replaces to end, and Stop goes back to the light before both](../../../test/effect-engine.test.ts) | Covered |
| SE-18 | A change and an effect are asked for in the same moment | They are done in that order, and the change stays | [an effect remembers a write that is still on its way](../../../test/lamp-owner.test.ts) and [a write asked for just after an effect ends it, and lasts](../../../test/lamp-owner.test.ts) | Covered |
| SE-19 | Two changes to one lamp in the same moment | The later one stays | [writes to the same lamp are done in the order they were asked for, whatever the first has to end](../../../test/lamp-owner.test.ts) | Covered |
| SE-20 | Effects, patterns, signals, changes and stops in a random order | The last change stays, and every other lamp has its original light | [random orders of effects, patterns, signals, writes and stops leave the last write or the original light](../../../test/lamp-owner.test.ts) | Covered |
| SE-21 | Stop is pressed while another change waits for its answer | The effect ends at once | [works while a write to the same lamps has no answer yet](../../../test/moving-light.test.ts) and [works while a color is dragged](../../../test/moving-light.test.ts) | Covered |
| SE-22 | The server cannot stop the effect | The page says so, and Stop can be pressed again | [says so when the server refuses, and can be pressed again](../../../test/moving-light.test.ts) | Covered |
| SE-23 | The bridge stops answering | The effect ends and the server keeps running | [ends without an unhandled error when the bridge stops answering](../../../test/effect-engine.test.ts) and [ends when the bridge fails in the middle of a step, and still puts every lamp back](../../../test/effect-engine.test.ts) | Covered |
| SE-24 | A lamp does not go back after an effect | The others do, and whoever stopped it is told | [says which problem each lamp had, and still puts the others back](../../../test/effect-engine.test.ts) and [says it once when the bridge stops answering during the restore](../../../test/effect-engine.test.ts) and [says nothing about a lamp that was silent before the effect](../../../test/effect-engine.test.ts) | Covered |
| SE-25 | A change ends an effect or a pattern, and a lamp does not go back | The answer to the change says so | [a write that ends the %s passes on what went wrong with its lamps, once](../../../test/lamp-owner.test.ts) | Covered |
| SE-26 | Stop on the page, and a lamp does not go back | A short message | [says so when a lamp did not go back](../../../test/moving-light.test.ts) | Covered |
| SE-27 | A lamp signals | It is exactly as it was afterwards, also when it was off | [leaves %s exactly as it was](../../../test/signal.test.ts) | Covered |
| SE-28 | A signal with nothing but a target | Two breaths in amber | [breathes twice in amber unless told otherwise](../../../test/signal.test.ts) | Covered |
| SE-29 | Any color and style | The right color, and no more than three flashes in a second | [in %p shows that color](../../../test/signal.test.ts) and [in the %s style never flashes more than three times in one second](../../../test/signal.test.ts) | Covered |
| SE-30 | Two signals on one lamp | They take turns, and the light from before both comes back | [on one lamp take turns, and the light from before both comes back](../../../test/signal.test.ts) | Covered |
| SE-31 | Somebody changes a lamp while it signals | The signal ends, and the change is the last thing the lamp gets | [%s ends the signal and lasts](../../../test/web-api.test.ts) | Covered |
| SE-32 | A change that names only the brightness | The color of the signal does not stay | [a write to %s in the middle of a signal ends it, lands last, and leaves nothing of the signal behind](../../../test/lamp-owner.test.ts) | Covered |
| SE-33 | A signal during an effect, a pattern or a stream | Refused, and the other goes on | [a signal is refused on the lamps of %s, which goes on](../../../test/lamp-owner.test.ts) | Covered |
| SE-34 | A signal on a plug, an unknown name or a lamp that does not answer | Refused, and nothing is written | [is refused when it %s](../../../test/signal.test.ts) | Covered |
| SE-35 | The house is read or saved during a signal | It shows the light from before | [the house does not show a signal](../../../test/web-api.test.ts) and [a space saved from the house in the middle of a signal has the light from before it](../../../test/web-api.test.ts) | Covered |
| SE-36 | The bridge refuses a step of a signal | The other lamps go back, and the reason is given | [that the bridge refuses puts the other lamps back, then says why](../../../test/signal.test.ts) | Covered |
| SE-37 | Apply with a fade | The lamps go back to the light before the preview, then the scene follows over that time | [starts from the light before the preview, and then plays the scene over that time](../../../test/scene-previews.test.ts) | Covered |
| SE-38 | Apply with a fade, and a scene moves | The movement is kept, before and after | [keeps the scene moving when it was set to move, and starts from a scene that moved before](../../../test/scene-previews.test.ts) | Covered |
| SE-39 | A fade cannot start | The page says so, and shows the light the room really has | [keeps the preview when the room cannot be put back first](../../../test/scene-previews.test.ts) and [ends the preview when only the scene fails, because the room is back by then](../../../test/scene-previews.test.ts) | Covered |
| SE-40 | The next preview after a fade | The list is on `Instant` again | [a chosen fade counts for one preview only, when it is %s](../../../test/rooms-view.test.ts) | Covered |
| SE-41 | A fade over minutes on real lamps | They change smoothly, and end at the scene | None. The tests check what the bridge is asked for and not what the lamps do | Not covered |
| SE-42 | An effect or a signal starts during a fade | The lamps go back to what the bridge reported when it began | None. What the bridge reports in the middle of a fade is not known here | Not covered |
| SE-43 | A bulb effect starts in a room | Only the lamps that have it, each at its own brightness, and they come on | [reaches the lamps of a room that have it, each at its own level, and turns them on](../../../test/light-write.test.ts) and [for a room starts at the levels from before a running room effect](../../../test/web-api.test.ts) | Covered |
| SE-44 | Off for a room or a lamp | The effect ends, and power and brightness stay | [ends on every lamp of a room that has effects, and changes neither power nor level](../../../test/light-write.test.ts) and [Off ends the effect and leaves the lamp's power and level](../../../test/bulb-effects.test.ts) | Covered |
| SE-45 | A room effect, a pattern, a signal or a Space ends or is undone | A bulb effect from before runs again, also in a lamp that is off | [goes on after %s is over](../../../test/web-api.test.ts) and [a bulb effect goes on after a signal, and the house shows it all along](../../../test/web-api.test.ts) | Covered |
| SE-46 | A room effect runs over a bulb effect | The bulb effect ends with the first step | [ends a bulb's own effect with its first step, and gives it back without a color](../../../test/effect-engine.test.ts) and [ends a bulb's own effect also when it takes over from another room effect](../../../test/effect-engine.test.ts) | Covered |
| SE-47 | A room is switched off and on, or put back after a preview | A bulb effect from before runs again, and one that began later ends | [gives a lamp back the bulb effect it ran](../../../test/room-switch.test.ts), [goes on after its room was put back](../../../test/web-api.test.ts) and [that began later ends when a room is put back, also on a lamp without color](../../../test/light-write.test.ts) | Covered |
| SE-48 | The chips of a room with different bulbs | Each effect once, amber when every answering lamp that has it runs it | [are those of all its lamps, each once, in the order of the bulbs](../../../test/bulb-effects.test.ts) and [show the right chips when %s](../../../test/bulb-effects.test.ts) | Covered |
| SE-49 | A group color, a scene or a dynamic scene reaches a bulb with an effect | The effect ends | None. A color for one lamp ended it on a real bridge. The other two were not tried | Not covered |

_Table 1. Scenes, effects and signals. The rule behind most rows is that Cancel, Stop and the end of a signal give you back exactly what you had._

How a render or an effect looks is a matter for your eyes. The tests check which colors are sent and not whether they are beautiful. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
