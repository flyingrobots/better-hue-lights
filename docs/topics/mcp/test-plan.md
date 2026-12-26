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
| MC-03 | A room that does not exist | The running effect is left alone | [an effect in a room that does not exist ends neither the pattern nor the effect](../../../test/lamp-owner.test.ts) | Covered |
| MC-04 | Two rooms with the same name | Refused | [two rooms of the same name are still refused](../../../test/house.test.ts) | Covered |
| MC-05 | Stop | The running effect ends | [is named while it runs, and not once it is stopped, even while its lamps go back](../../../test/effect-engine.test.ts) | Covered |
| MC-06 | Stop, and a lamp does not go back | The agent is told | [a typed stop says which lamps are not back](../../../test/control.test.ts) | Covered |
| MC-07 | `set_room` or `recall_scene` during an effect in that room | The effect ends first | [%s ends the effect first](../../../test/control.test.ts) | Covered |
| MC-08 | The bridge warns about a change | The agent is told | [%s tells the agent what the bridge warned about](../../../test/mcp-effect.test.ts) | Covered |
| MC-09 | The agent disconnects during an effect | The lamps go back | [puts its lamps back when the agent disconnects](../../../test/mcp-effect.test.ts) | Covered |
| MC-10 | The server is told to stop during an effect | The lamps go back | [puts its lamps back on %s](../../../test/mcp-effect.test.ts) | Covered |

_Table 1. The MCP server. It adds little of its own, so most of its behavior is tested in the core._

The effect tests run the real server with a stand-in bridge. The other tools that change a light are tested through their core functions only. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
