---
title: Command line test plan
summary: Trace each promise about the command line to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Command line test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| CL-01 | `--help` | Only JSON lines, each with its schema | [help emits only JSON lines with schema ids](../../../test/cli-contract.test.ts) | Covered |
| CL-02 | Both forms of help | Every command is named | [both forms of help name every command in the usage](../../../test/cli-contract.test.ts) | Covered |
| CL-03 | `--schema` | Every file in `schemas/` | [--schema prints every schema file](../../../test/cli-contract.test.ts) | Covered |
| CL-04 | An unknown command | Exit code 2 and one error line | [unknown command exits 2 with a schema error line](../../../test/cli-contract.test.ts) | Covered |
| CL-05 | `discover` | The bridge, without using a key | [reports the located bridge without contacting a key](../../../test/cli-contract.test.ts) | Covered |
| CL-06 | `lights` before pairing | Refused | [refuses to list lights before pairing](../../../test/cli-contract.test.ts) | Covered |
| CL-07 | `set ID --off` | The light turns off | [turns a light off](../../../test/cli-contract.test.ts) | Covered |
| CL-08 | Power and brightness sentences | The right room and value | [turns a named room off](../../../test/command.test.ts) and [sets room brightness from a spoken percentage](../../../test/command.test.ts) | Covered |
| CL-09 | Scene and effect sentences | The right scene, room and effect | [recalls a scene in its room](../../../test/command.test.ts) and [starts a named animation in a room](../../../test/command.test.ts) | Covered |
| CL-10 | The bridge warns about a change | The warning is in the output | [set reports %s, in a line that fits its schema](../../../test/cli-contract.test.ts) and [command puts the bridge's warning in its result](../../../test/cli-contract.test.ts) | Covered |
| CL-11 | An unknown room | An error and not a guess | [rejects an unknown room instead of guessing](../../../test/command.test.ts) | Covered |
| CL-12 | A name that fits a room and a zone | The room | [give way to a room when a name fits both](../../../test/house.test.ts) | Covered |
| CL-13 | An effect started with `command` | The command ends only when the effect does | [is reported at once, and the command ends only when the effect does](../../../test/cli-effect.test.ts) | Covered |
| CL-14 | Ctrl-C during an effect | The lamps go back, and the exit code is 0 | [puts its lamps back on %s](../../../test/cli-effect.test.ts) | Covered |
| CL-15 | An effect while the web server is up | It runs there, and the command ends at once | [with a web server running, an effect runs there and the command does not wait for it](../../../test/cli-effect.test.ts) | Covered |
| CL-16 | `signal` | The lamp is as it was, also after Ctrl-C | [leaves the lamp as it was](../../../test/cli-effect.test.ts) and [is cut short by Ctrl-C, and still leaves the lamp as it was](../../../test/cli-effect.test.ts) | Covered |
| CL-17 | The options of `signal` | Passed on, and a wrong value is refused | [passes on its color, pulses and style](../../../test/cli-contract.test.ts) and [with %s is refused](../../../test/cli-contract.test.ts) | Covered |
| CL-18 | The bridge fails during an effect | Exit code 1 and one error line | [that is cut short is an error line and exit code 1](../../../test/cli-effect.test.ts) | Covered |
| CL-19 | A lamp does not go back after an effect | The command fails with the reason | [fails for whoever waits for it](../../../test/effect-engine.test.ts) | Covered |
| CL-20 | A sentence with a time | The time is read apart from the brightness, and names stay whole | [with a time to fade over](../../../test/command.test.ts) | Covered |
| CL-21 | A time above 100 minutes, or two times | An error | [refuses %s](../../../test/command.test.ts) | Covered |

_Table 1. Output, exit codes and sentences. The output is a contract, so a script that reads it keeps working._

The three stop signals are tested with a real process and a stand-in bridge. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
