---
title: Bridge test plan
summary: Trace each promise about pairing and the bridge connection to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Bridge test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| BR-01 | The button is pressed | The key is stored and never printed | [stores the application key and never prints it](../../../test/cli-contract.test.ts) | Covered |
| BR-02 | The button is not pressed yet | It keeps asking, then pairs | [keeps asking while the link button is unpressed, then pairs](../../../test/cli-contract.test.ts) | Covered |
| BR-03 | A bridge announces itself | Name, host, ID and model are read | [reads a Hue bridge browse line](../../../test/mdns-parse.test.ts) and [reads host and bridge id from a lookup](../../../test/mdns-parse.test.ts) | Covered |
| BR-04 | The bridge is silent | The request fails after ten seconds | [get ten seconds unless told otherwise](../../../test/hue-http.test.ts) | Covered |
| BR-05 | The bridge hangs up halfway through an answer | The request fails and does not wait | [fail when the bridge hangs up halfway through its answer](../../../test/hue-http.test.ts) | Covered |
| BR-06 | Two calls to one bridge | They share one connection pool, and another bridge ID gets its own | [reuses one keep-alive agent for the same bridge](../../../test/hue-http.test.ts) and [uses a separate agent for a different bridge id](../../../test/hue-http.test.ts) | Covered |
| BR-07 | The bridge drops its change feed | It reconnects after 1, 2, 4, 8, 16, then 30 seconds | [waits 1, 2, 4, 8, 16, then 30 seconds while the bridge is away](../../../test/hue-events.test.ts) | Covered |
| BR-08 | A page asks for the house | The answer has no keys in it | [house snapshot omits bridge credentials](../../../test/web-api.test.ts) | Covered |
| BR-09 | A certificate with another bridge's ID, or from another root | The connection is refused | No test. Read `bridgeTls` in `src/hue-http.ts` | Not covered |
| BR-10 | `credentials.json` after pairing | Mode `0600` | [is private to this user, in a folder that is too, and leaves nothing else there](../../../test/cli-contract.test.ts) and [becomes private when the old one was open to others](../../../test/cli-contract.test.ts) | Covered |
| BR-11 | Pairing again is interrupted | The old keys still work | [is replaced in one step, never written over](../../../test/cli-contract.test.ts) | Covered |
| BR-12 | A real button press | A key that works | Needs a bridge and a hand | Manual |

_Table 1. Pairing and transport. The certificate rules have no test of their own, so a change to them needs a check against a real bridge._

BR-09 and BR-12 are the weak spots, because nothing checks them automatically. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
