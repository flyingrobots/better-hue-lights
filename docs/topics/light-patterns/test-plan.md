---
title: Light patterns test plan
summary: Trace each promise about light patterns to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Light patterns test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| LP-01 | Any place, time and seed | The same color every time | [%s gives the same color for the same place, time, and seed, in any order](../../../test/spatial-shaders.test.ts) | Covered |
| LP-02 | Storm at full speed | Three flashes at most in any second | [never flashes more than three times in a second, even at full speed](../../../test/spatial-shaders.test.ts) | Covered |
| LP-03 | Intensity goes to 0 | Black | [%s scales with intensity, down to black](../../../test/spatial-shaders.test.ts) | Covered |
| LP-04 | An entertainment area | 50 frames a second, each channel with its own color | [streams each channel the color of its own place, 50 times a second](../../../test/spatial-engine.test.ts) | Covered |
| LP-05 | A room without its own area | One lamp at a time, 100 ms apart | [writes to one lamp at a time, 100 ms apart, and streams nothing](../../../test/spatial-engine.test.ts) | Covered |
| LP-06 | An area that also covers another room | The room does not stream through it | [a room streams only through an area with exactly its lamps](../../../test/floorplan.test.ts) | Covered |
| LP-07 | Stop | Every lamp goes back, also the ones that were off | [a stop ends the stream, then puts back every lamp, also the ones that were off](../../../test/spatial-engine.test.ts) | Covered |
| LP-08 | Another app takes the stream | The pattern ends and leaves the lamps to it | [a stream the bridge ends is over, and its lamps are left alone](../../../test/spatial-engine.test.ts) | Covered |
| LP-09 | Another app is already streaming | The start is refused | [a stream another app runs is left alone](../../../test/spatial-engine.test.ts) | Covered |
| LP-10 | A lamp is changed from the page | The pattern ends if it uses that lamp | [a write elsewhere leaves it running, and a write to its lamps ends it](../../../test/spatial-engine.test.ts) | Covered |
| LP-11 | Lamps that do not answer | They are skipped, and a room of them is refused | [silent lamps are skipped, and a room of them is refused](../../../test/spatial-engine.test.ts) | Covered |
| LP-12 | Ten writes in a row fail | The pattern ends | [one failure is passed over, and ten in a row end it](../../../test/clip-painter.test.ts) | Covered |
| LP-13 | Dots are moved and reset | Stored dot by dot, and a reset is for one room | [are stored dot by dot, and a reset forgets that room's alone](../../../test/spatial-engine.test.ts) | Covered |
| LP-14 | `floorplan.json` is damaged | The error names the file | [names a damaged file with %s](../../../test/floorplan.test.ts) | Covered |
| LP-15 | The server stops during a pattern | The stream ends, then the lamps go back, within four seconds | [end a pattern's stream, then put its lamps back](../../../test/shutdown.test.ts) and [a bridge that never answers holds it for four seconds at most](../../../test/shutdown.test.ts) | Covered |

_Table 1. Patterns. LP-02 is a safety limit, so a change must never weaken it._

The tests use a stand-in bridge. How a pattern looks on real lamps has not been recorded, so watch one before you rely on it. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
