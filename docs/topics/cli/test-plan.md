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
| CL-10 | An unknown room | An error and not a guess | [rejects an unknown room instead of guessing](../../../test/command.test.ts) | Covered |
| CL-11 | A name that fits a room and a zone | The room | [give way to a room when a name fits both](../../../test/house.test.ts) | Covered |
| CL-12 | An effect started with `command` | It should play to its end, but it stops when the command exits | Known gap, found by reading `src/cli.ts` | Known gap |

_Table 1. Output, exit codes and sentences. The output is a contract, so a script that reads it keeps working._

CL-12 is a known fault. Whoever fixes it should add the test here first. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
