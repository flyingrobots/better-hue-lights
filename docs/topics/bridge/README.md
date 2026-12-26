---
title: Pair with a Hue bridge
summary: How pairing works, where the key is kept and how the app checks it is talking to your bridge.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Pair with a Hue bridge

Pairing gives this app a key that the bridge made for it. You do it once per machine, with your hand on the bridge, and no Hue account is involved.

## Pair

Start the command first, then press the button.

1. Connect to the same network as the bridge.
2. Run the command:

   ```bash
   bun src/cli.ts --human pair
   ```

   _Listing 1. It finds the bridge, then waits up to 300 seconds. `--timeout` changes the wait._

3. When it says `Press the round link button on the Hue bridge.`, press the button.

The command then prints the bridge ID and the file that holds the key, but never the key itself. If more than one bridge answers, name yours with `--bridge`, as the [command line reference](../cli/README.md#pair) shows.

## Where the key is kept

The key is in `~/.config/better-hue-lights/credentials.json`. If `XDG_CONFIG_HOME` is set, the folder is there instead of in `~/.config`.

| Field | What it is |
| --- | --- |
| `bridgeHost` | The address used to reach the bridge |
| `bridgeId` | The 16-character ID that the bridge's certificate must carry |
| `applicationKey` | Signs every request. Anyone who has it and can reach the bridge controls your lights |
| `clientKey` | Used only for [entertainment streaming](../entertainment/README.md) |

_Table 1. The credentials file. Treat both keys like passwords._

The file has mode `0600`, so only your user account can read it. To pair again, for example after a bridge reset, run `pair` again. It replaces the file in one step, so if it is interrupted, the old keys still work.

## How the connection is checked

Every call to the bridge uses HTTPS, and the check is never turned off. A Hue bridge has a certificate signed by the Philips Hue root and named after the bridge ID, not after an address. The app trusts only that root, which is in `certs/hue-bridge-ca.pem`, and refuses a certificate whose name is not the paired bridge ID.

This means that another device on your network cannot pose as your bridge, even if it takes over the bridge's address. The first contact with `--bridge` is the exception: the ID is not known yet, so any genuine Hue bridge is accepted.

## Limits

A request that gets no answer for ten seconds fails. At most four requests run at once, over connections that stay open between calls. The bridge's change feed has its own connection with no timeout, because a quiet house sends nothing.

The bridge must have the v2 API, which this app uses for everything except discovery and pairing. The [test plan](test-plan.md) lists what is checked automatically.
