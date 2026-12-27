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
| MC-01 | A client connects over standard input and output | Every tool is listed | [lists every tool, and says when no bridge is paired](../../../test/mcp-stdio.test.ts) | Covered |
| MC-02 | A tool is called before pairing | An error result that says so | [lists every tool, and says when no bridge is paired](../../../test/mcp-stdio.test.ts) | Covered |
| MC-03 | A room that does not exist | The running effect is left alone | [an effect in a room that does not exist ends neither the pattern nor the effect](../../../test/lamp-owner.test.ts) | Covered |
| MC-04 | Two rooms with the same name | Refused | [two rooms of the same name are still refused](../../../test/house.test.ts) | Covered |
| MC-05 | Stop | The running effect ends | [is named while it runs, and not once it is stopped, even while its lamps go back](../../../test/effect-engine.test.ts) | Covered |
| MC-06 | Stop, and a lamp does not go back | The agent is told | [a typed stop says which lamps are not back](../../../test/control.test.ts) | Covered |
| MC-07 | `set_room` or `recall_scene` during an effect in that room | The effect ends first | [%s ends the effect first](../../../test/control.test.ts) | Covered |
| MC-08 | The bridge warns about a change | The agent is told | [%s tells the agent what the bridge warned about](../../../test/mcp-effect.test.ts) | Covered |
| MC-09 | The agent disconnects during an effect | The lamps go back | [puts its lamps back when the agent disconnects](../../../test/mcp-effect.test.ts) | Covered |
| MC-10 | The server is told to stop during an effect | The lamps go back | [puts its lamps back on %s](../../../test/mcp-effect.test.ts) | Covered |
| MC-11 | `signal_lamp` | It answers once the lamp is back | [signal_lamp blinks the lamp and answers when it is back](../../../test/mcp-effect.test.ts) | Covered |
| MC-12 | The web server is up | Effects, patterns and Spaces run there | [an agent's effect and pattern run there](../../../test/mcp-effect.test.ts) and [its spaces can be listed and applied](../../../test/mcp-effect.test.ts) | Covered |
| MC-13 | The agent disconnects while the web server is up | The effect goes on | [an effect goes on when its agent leaves](../../../test/mcp-effect.test.ts) | Covered |
| MC-14 | The web server does not answer within half a second | The request goes to the bridge | [gives up on one that does not answer within half a second](../../../test/server-client.test.ts) and [finds none where nothing listens](../../../test/server-client.test.ts) | Covered |
| MC-15 | The web server refuses the address | An error, and nothing goes to the bridge | [says so when the server refuses this address](../../../test/server-client.test.ts) | Covered |
| MC-16 | The web server comes up while something runs here | That ends before the server takes over | [a server that comes up takes over with %s, and what ran here ends first](../../../test/hue-control.test.ts) | Covered |
| MC-17 | A request fails at the web server | It is not repeated on the bridge | [a request that fails at the server is not repeated here](../../../test/hue-control.test.ts) | Covered |
| MC-18 | `set_room` or `recall_scene` with `durationSec` | The bridge gets the time in milliseconds, and more than 6000 seconds is refused | [an agent can fade a room and a scene over minutes, and is told when that is too long](../../../test/mcp-effect.test.ts) and [of %s reaches the bridge](../../../test/hue-control.test.ts) | Covered |
| MC-19 | `set_room` with neither `on` nor `brightness` | Refused, and an effect in the room goes on | [refuses to set a room to nothing, and an effect there goes on](../../../test/hue-control.test.ts) | Covered |

_Table 1. The MCP server. It adds little of its own, so most of its behavior is tested in the core and in the two ways to reach it._

The tests in `mcp-effect.test.ts` run the real server with a stand-in bridge. `hue-control.test.ts` runs each request both ways, straight to the bridge and through the web server, and expects the same answers and the same lamps. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
