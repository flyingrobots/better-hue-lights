---
title: Deployment test plan
summary: Trace each promise about the deploy script and shutdown to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Deployment test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| DE-01 | No settings file | It is named, and nothing runs | [a missing file is named, and nothing runs](../../../test/deploy-script.test.ts) | Covered |
| DE-02 | A setting is missing or empty | Refused, and nothing runs | [a file without %s is refused, and nothing runs](../../../test/deploy-script.test.ts) and [an empty %s is refused, and nothing runs](../../../test/deploy-script.test.ts) | Covered |
| DE-03 | An unsafe remote folder | Refused, and nothing runs | [the remote folder %p is refused, and nothing runs](../../../test/deploy-script.test.ts) | Covered |
| DE-04 | Complete settings | Build, copy, restart, then check the site | [builds before it copies, restarts and checks the site](../../../test/deploy-script.test.ts) | Covered |
| DE-05 | Old files on the server | Deleted only inside the app's own folders | [deletes only inside the app's own folders on the server](../../../test/deploy-script.test.ts) | Covered |
| DE-06 | The example file | A complete set of settings | [the example file is a complete, usable set of settings](../../../test/deploy-script.test.ts) | Covered |
| DE-07 | The server is told to stop | It exits once the lamps are back, or after four seconds | [exits once every stop is done](../../../test/shutdown.test.ts) and [a bridge that never answers holds it for four seconds at most](../../../test/shutdown.test.ts) | Covered |

_Table 1. Deploy and shutdown. The script runs against stand-ins for `ssh`, `rsync` and `curl`, so no test reaches a server._

The LaunchAgent and Tailscale steps depend on your machine and have no test. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
