---
title: HTTP API test plan
summary: Trace each promise about the HTTP API to a named test, or see that it has none.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# HTTP API test plan

Use Table 1 when you change something that the [topic page](README.md) promises. Covered means that the named test checks the expected result.

| ID | Case | Expected result | Evidence | Status |
| --- | --- | --- | --- | --- |
| HA-01 | `GET /api/house` | A fresh read, without keys | [house read refreshes rooms, zones, lights, scenes, and Zigbee](../../../test/web-api.test.ts) and [house snapshot omits bridge credentials](../../../test/web-api.test.ts) | Covered |
| HA-02 | `PUT /api/lights/:id` with a brightness | The lamp turns on, and warnings come back | [brightness write turns the light on and returns bridge warnings](../../../test/web-api.test.ts) | Covered |
| HA-03 | `PUT /api/lights/:id` with no fields | Refused | [rejects a light write with no fields](../../../test/web-api.test.ts) | Covered |
| HA-04 | `PUT /api/rooms/:id` | One group write | [sends a warmth to the room's grouped light without changing its power](../../../test/light-write.test.ts) | Covered |
| HA-05 | `POST /api/rooms/:id/restore` | A lamp that was off stays off | [restores an off light without turning it back on](../../../test/web-api.test.ts) | Covered |
| HA-06 | `POST /api/scenes/:id/recall` with a wrong `dynamic` | Refused | [scene recall refuses a dynamic value that is not a boolean](../../../test/web-api.test.ts) | Covered |
| HA-07 | The bridge warns about a write, a scene or a typed command | The warning is in the answer | [about %s is in the answer](../../../test/web-api.test.ts) and [is absent when %s goes well](../../../test/web-api.test.ts) | Covered |
| HA-08 | A stop, and a lamp does not go back | The problem is in `warnings` | [about a lamp that did not go back is in the answer of %s](../../../test/web-api.test.ts) | Covered |
| HA-09 | `GET /api/scenes/:id/thumb` | The stored picture | [serves a cached scene thumbnail for the current signature](../../../test/web-api.test.ts) | Covered |
| HA-10 | The Space routes | List, save, apply and delete | [saves the current house as a space](../../../test/web-api.test.ts) and [updates, applies, and deletes a space](../../../test/web-api.test.ts) | Covered |
| HA-11 | The effect routes | They name the running effect | [the house and both effect routes name the running effect](../../../test/web-api.test.ts) | Covered |
| HA-12 | `POST /api/animations/stop` | It answers once the lamps are back | [%s answers once the lamps are back, with the house as it was](../../../test/web-api.test.ts) | Covered |
| HA-13 | The pattern routes | Start, name and stop, and move dots | [starts a pattern, names it in the house, and stops it with the house as it was](../../../test/web-api.test.ts) and [moves dots and puts them back](../../../test/web-api.test.ts) | Covered |
| HA-14 | The entertainment routes | Start, report and stop | [starts a stream, reports it, and stops it](../../../test/web-api.test.ts) | Covered |
| HA-15 | A browser opens `/api/events` | The whole house first, then one patch per 100 ms | [a new browser gets the whole house first](../../../test/house-feed.test.ts) and [a burst of events becomes one patch per 100 ms](../../../test/house-feed.test.ts) | Covered |
| HA-16 | `GET /api/health` | The name of the app, without a bridge | [the health check names the app, and asks no bridge](../../../test/web-api.test.ts) | Covered |
| HA-17 | `POST /api/signal` | It answers once the lamp is back, and a wrong body is refused | [blinks a lamp, and answers when it is back](../../../test/web-api.test.ts) and [refuses %s and leaves the bridge alone](../../../test/web-api.test.ts) | Covered |
| HA-18 | The connection is idle | A comment every 25 seconds | [an idle stream gets a comment every 25 seconds](../../../test/house-feed.test.ts) | Covered |
| HA-19 | A browser falls behind | It is cut off | [can be cut off for falling behind](../../../test/house-feed.test.ts) | Covered |
| HA-20 | Node serves the event stream | Events arrive before it ends | [an event stream reaches the client before it ends](../../../test/node-response.test.ts) | Covered |
| HA-21 | A write from another site, port, name or sandboxed page | Refused, and nothing reaches the bridge | [%s cannot change a light](../../../test/request-guard.test.ts) | Covered |
| HA-22 | A write from the page itself, or from a script | Accepted | [%s can change a light](../../../test/request-guard.test.ts) | Covered |
| HA-23 | A name that a stranger could own | Refused, for reads as well | [%s is refused, for reading as well](../../../test/request-guard.test.ts) | Covered |
| HA-24 | A private name, an IP address or a listed name | Accepted | [%s is accepted](../../../test/request-guard.test.ts) and [a name that the settings list is accepted, and only that name](../../../test/request-guard.test.ts) | Covered |
| HA-25 | `durationMs` on a light, a room, a restore, a scene or in a sentence | The bridge gets that duration | [a fade of %s goes to the bridge, which does it by itself](../../../test/web-api.test.ts) and [is sent for %s](../../../test/light-write.test.ts) | Covered |
| HA-26 | A `durationMs` above 100 minutes, below 0 or not whole | Refused, and nothing is sent | [a fade of %s that is longer than the bridge can do is refused, and nothing is sent](../../../test/web-api.test.ts) and [for %s can last from nothing to 100 minutes](../../../test/light-write.test.ts) | Covered |
| HA-27 | `durationMs` and nothing else | Refused | [is not a change on its own](../../../test/light-write.test.ts) | Covered |
| HA-28 | `GET /api/health` with a diary | The name of the app, each lamp and the 50 newest changes, without a bridge | [the health check also reports on the lamps when there is a diary, and still asks no bridge](../../../test/web-api.test.ts) and [has every lamp of the house, and the 50 newest changes, newest first](../../../test/health-diary.test.ts) | Covered |
| HA-29 | A lamp drops off or returns with no page open | One entry for each change, also when both come at once | [the whole house at the start, and a lamp that drops, with no page open](../../../test/house-feed.test.ts) and [a drop and a return that arrive together, one after the other](../../../test/house-feed.test.ts) | Covered |
| HA-30 | A lamp changed while the server or the bridge was away | It is noted at the next read | [notes what changed while the server was down, and nothing that did not](../../../test/health-diary.test.ts) and [a lamp that changed while the bridge was away](../../../test/house-feed.test.ts) | Covered |
| HA-31 | More than 2,000 changes | The oldest go, but never the last one of a lamp | [keeps the last 2,000 changes](../../../test/health-diary.test.ts) and [never forgets the last change of a lamp, however old it is](../../../test/health-diary.test.ts) | Covered |
| HA-32 | A damaged diary, a full disk or a file that cannot be read | The server goes on, and overwrites nothing that it could not read | [passes over %s, and mends the file with the next change](../../../test/health-diary.test.ts), [keeps going when the disk is full, and catches up later](../../../test/health-diary.test.ts) and [does not write over a file it could not read](../../../test/health-diary.test.ts) | Covered |
| HA-33 | `effect` on a light | The bridge gets that effect, and the house names it | [a light is sent %s](../../../test/light-write.test.ts) and [starts an effect on one light, and the house says so](../../../test/web-api.test.ts) | Covered |
| HA-34 | An effect that the lamp or the room does not have, or one with a color | Refused with a reason, nothing is sent, and a running room effect goes on | [refuses %s, and writes nothing](../../../test/web-api.test.ts), [a refused %s %s leaves a running room effect alone](../../../test/web-api.test.ts) and [is refused %s](../../../test/light-write.test.ts) | Covered |
| HA-35 | `POST /api/rooms/:id/effect` | It starts on the lamps of the room or zone that have it, and `no_effect` ends it | [starts an effect on the lamps of a room that have it, and ends it](../../../test/web-api.test.ts) and [reaches the lamps of a zone](../../../test/web-api.test.ts) | Covered |
| HA-36 | A bulb effect starts or ends outside this app | `activeEffect` changes in a `patch` | [a bulb effect that %s is a change of the light](../../../test/hue-events.test.ts) and [a bulb effect that starts or ends reaches the open pages as a patch](../../../test/house-events.test.ts) | Covered |

_Table 1. Routes and live events. Each test calls the same function that the server calls._

The routes for Spaces, patterns and streaming have more cases in the plans of those topics. Run the tests as in [development](../../workflows/development/README.md#run-the-checks).
