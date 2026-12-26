---
title: MCP server test plan
summary: Trace each promise about the MCP server to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# MCP server test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| MC-01 | A client connects over standard input and output | The six tools are listed | [lists room, scene, animation, and spoken-command tools](../../../test/mcp-stdio.test.ts) | Covered |
| MC-02 | A tool is called before pairing | An error result that says so | [lists room, scene, animation, and spoken-command tools](../../../test/mcp-stdio.test.ts) | Covered |
| MC-03 | A room that does not exist | The running effect is left alone | [a room that does not exist leaves the running effect alone](../../../test/control.test.ts) | Covered |
| MC-04 | Two rooms with the same name | Refused | [two rooms of the same name are still refused](../../../test/house.test.ts) | Covered |
| MC-05 | Stop | The running effect ends | [names the running effect, and nothing once it is stopped, even while its lamps go back](../../../test/control.test.ts) | Covered |
| MC-06 | The client closes during an effect | The lamps stay where they are | No test. Seen by reading `src/mcp-server.ts` | Not covered |

_Table 1. The MCP server. It adds little of its own, so most of its behavior is tested in the core._

No test calls a tool that changes a light through MCP. The core functions behind them are tested directly. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
