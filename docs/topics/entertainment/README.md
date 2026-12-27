---
title: Entertainment streaming
summary: Send colors to a Hue entertainment area 50 times a second, and know who owns the lamps meanwhile.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Entertainment streaming

The server can stream colors straight to a Hue entertainment area. Use it when you want to hold exact colors on an area's channels. For moving colors, [light patterns](../light-patterns/README.md) already use the same stream.

## Areas and channels

You set an area up in the Hue app. It has numbered channels, one for each lamp or for each segment of a gradient lamp, and each channel has a place in the room from -1 to 1 on three axes.

`GET /api/entertainment` lists your areas with their channel numbers. An area can have up to 20 channels here.

## Start and stop

> [!CAUTION]
> Starting takes over every lamp in the area. A channel without a color is black, so a start without `channels` turns the area dark.

This example holds one channel at red and keeps the others black.

```bash
curl -X POST http://127.0.0.1:4527/api/entertainment/start \
  -d '{"area":"Movie corner","channels":[{"channelId":0,"r":65535,"g":0,"b":0}]}'
```

_Listing 1. Runnable with your own area's name. Levels run from 0 to 65535, and `area` takes a name or an ID._

The answer says what is streaming.

```json
{"ok":true,"stream":{"areaId":"11111111-2222-4333-8444-555555555555","area":"Movie corner","lightIds":["lamp-1"],"framesSent":1,"runningMs":0}}
```

_Listing 2. Observed from a made-up house with a stand-in bridge. The numbers count up while the stream runs._

`POST /api/entertainment/stop` ends the stream and frees the area. This server does not put the lamps back afterwards, unlike with a pattern, so recall a scene to get your light back.

## Who has the lamps

The bridge carries one stream at a time, and this app does not take one from another app.

| Situation | What happens |
| --- | --- |
| Another app is streaming | The start is refused, and the error names the area |
| This server already streams elsewhere | Its own stream ends first |
| An effect runs on the same lamps | The effect ends first |
| The bridge ends the stream | The server logs the reason and does not reconnect |
| The server dies | Hue documents that the bridge frees the area after about 10 seconds without a frame |

_Table 1. Ownership. This server gives way to other apps, and only replaces what it started itself._

The last row comes from Hue's documentation and was not tried here.

## The connection

Frames go to UDP port 2100 on the bridge over DTLS 1.2. The application key is the identity and the client key is the shared secret, both from [pairing](../bridge/README.md#where-the-key-is-kept). A lost handshake is tried three times.

A frame goes out every 20 ms. One that is late is skipped, not sent in a burst, so a busy server never floods the bridge. The [test plan](test-plan.md) links these rules to tests.
