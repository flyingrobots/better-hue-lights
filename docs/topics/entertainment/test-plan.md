---
title: Entertainment test plan
summary: Trace each promise about entertainment streaming to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Entertainment test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| EN-01 | A frame | The documented bytes | [matches the documented layout byte for byte](../../../test/entertainment.test.ts) | Covered |
| EN-02 | A running stream | 50 frames a second, with the next sequence number | [sends 50 frames a second, each with the next sequence byte](../../../test/entertainment.test.ts) | Covered |
| EN-03 | A channel without a color | Black | [every frame carries every channel, black until it is given a color](../../../test/entertainment.test.ts) | Covered |
| EN-04 | A late timer | Missed frames are skipped | [a late timer skips the frames it missed and returns to the 20 ms grid](../../../test/entertainment.test.ts) | Covered |
| EN-05 | Another app is streaming | Its area is left alone | [an area another app is streaming to is left alone](../../../test/entertainment.test.ts) | Covered |
| EN-06 | A second area is started | The first one ends | [a second area replaces the first, because the bridge carries one stream](../../../test/entertainment.test.ts) | Covered |
| EN-07 | The handshake fails | The area is freed | [a failed handshake releases the area](../../../test/entertainment.test.ts) | Covered |
| EN-08 | A real DTLS 1.2 server | The packet arrives | [carries a packet to a DTLS 1.2 PSK server, then closes without a report](../../../test/hue-dtls.test.ts) | Covered |
| EN-09 | A lost handshake | Three tries, then an error | [tries a lost handshake again](../../../test/hue-dtls.test.ts) and [gives up after three handshakes](../../../test/hue-dtls.test.ts) | Covered |
| EN-10 | A failed start | No key in the error | [keeps the keys out of a failed start](../../../test/web-api.test.ts) | Covered |

_Table 1. Streaming. The packet and the handshake are checked against outside references: Hue's documented layout and OpenSSL's own server._

EN-08 is skipped without OpenSSL 3 or newer. A stream to real lamps has no automatic check. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
