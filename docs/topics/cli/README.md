---
title: Command line
summary: Every command, option, output line and exit code of the better-hue-lights command.
type: reference
created: 2026-12-26T10:45:00-08:00
visibility: public
---

# Command line

The command line finds and pairs a bridge, and reads and sets lights from a script. Run it from the project folder with `bun src/cli.ts`.

## Output

By default every line is one JSON object, so a script can read it. Results go to standard output and errors to standard error. Each object names its schema in `_schema`, and `kind` says what it is.

| Option | Effect |
| --- | --- |
| `--human` or `--humanize` | Prints plain sentences and not JSON |
| `--help` or `-h` | Describes the commands |
| `--schema` | Prints the JSON Schema of every kind of line, from the `schemas/` folder |

_Table 1. Options for every command. They can come before or after the command's name._

Use `--human` when you read the output yourself, and leave it out in scripts.

## Commands

Only `discover` and `pair` work before pairing.

| Command | What it does |
| --- | --- |
| `discover` | Prints one line for each bridge on the network |
| `pair` | Waits for the button, then stores the key |
| `lights` | Prints one line for each light |
| `set ID` | Changes one light |
| `command WORDS` | Runs one sentence, such as `turn the kitchen off` |
| `signal TARGET` | Blinks a light or a room, then puts it back |

_Table 2. The commands. `lights` prints the IDs that `set` needs._

`command` and `signal` go through the web server when it is up, and otherwise straight to the bridge. They look for it at `http://127.0.0.1:4527`, or at the address in `BETTER_HUE_LIGHTS_URL`, for half a second. `lights` and `set` always talk to the bridge.

The sections below give the details of each one that takes options.

### pair

`pair` finds the bridge, unless you name it, and asks it for a key once a second until you press the button.

| Option | Value | Default |
| --- | --- | --- |
| `--bridge HOST` | A host name or address. Needed if more than one bridge answers | The one bridge it finds |
| `--timeout SEC` | 1 to 999 seconds | 300 |

_Table 3. Options of `pair`. [Pair with a Hue bridge](../bridge/README.md) explains what is stored._

It never prints the key, in either form of output.

### set

`set` needs a light ID and at least one of its options.

| Option | Effect |
| --- | --- |
| `--on`, `--off` | Turns the light on or off |
| `--brightness N` | Sets 0 to 100. By itself, it does not turn on a light that is off |

_Table 4. Options of `set`. If you give both `--on` and `--off`, the last one counts._

This turns one light on at 40 percent:

```bash
LIGHT_ID="${LIGHT_ID:?set LIGHT_ID to an id from the lights command}"
bun src/cli.ts --human set "$LIGHT_ID" --on --brightness 40
```

_Listing 1. Runnable once `LIGHT_ID` is set. It changes a real light._

The command reports what it sent, not what the lamp did. If the bridge says that the lamp may not have followed, for example because it has no power, `warnings` in the output repeats that. Run `lights` to see the result.

### command

`command` takes a sentence and prints the result. It works for rooms, zones and scenes. The result of a change to a room or of a scene has the same `warnings`, which is empty when nothing went wrong.

With the web server up, an effect runs there. The command ends at once, and the page shows the effect and can stop it. `stop the animation` stops it too.

Without the web server, an effect prints its result when it starts, and then the command keeps running for about 22 seconds, until the effect ends and the lamps are back. If the effect is cut short or a lamp does not go back, the command ends with an error line and exit code `1`. Press Ctrl-C to end it early. The lamps go back in that case too, and the exit code is `0`. A second Ctrl-C quits at once and can leave the lamps as they are.

`stop the animation` then has nothing to stop, because each command knows only its own effect.

### signal

`signal` tells you something with a lamp, such as that a build is done. `TARGET` is a light, a room or a zone, by its name or ID. [Signal with a lamp](../scenes-and-effects/README.md#signal-with-a-lamp) has the rules.

| Option | Value | Default |
| --- | --- | --- |
| `--color` | `amber`, `green`, `red` or `blue` | `amber` |
| `--pulses` | 1 to 4 | 2 |
| `--style` | `breathe`, which is slow and soft, or `pulse`, which is quicker | `breathe` |

_Table 5. Options of `signal`. Any other color needs the [HTTP API](../http-api/README.md#effects-commands-and-signals) or the MCP server._

This turns a lamp green when the tests pass, and red when they fail:

```bash
bun test && COLOR=green || COLOR=red
bun src/cli.ts signal "Desk lamp" --color "$COLOR"
```

_Listing 2. Runnable with your own lamp's name. The lamp is back as it was when the command ends._

The line it prints has the `lamps`, a `status` and `warnings`. The status is `done`, or `cancelled` if somebody changed the lamp in the middle. Both have exit code `0`, so a script does not fail because you touched a light. Ctrl-C without the web server also puts the lamps back.

## Sentences it understands

The same sentences work here, in the page's command box, in `POST /api/command` and in the MCP tool `run_command`.

| To do this | Say |
| --- | --- |
| Turn a room on or off | `turn the kitchen off` |
| Set brightness | `set the living room to 40 percent` |
| Play a scene | `play Relax in the living room` |
| Fade over minutes | `fade the bedroom to Relax over 30 minutes` |
| Start an effect | `animate the kitchen with breathe` |
| Stop an effect | `stop the animation` |
| List the house | `list rooms` |

_Table 6. Sentences. Use your own room and scene names._

This is a small set of patterns, not a language model. An unknown room is an error and never a guess. If a name fits a room and a zone, the room wins, and a zone needs its full name.

### Fade over minutes

Add a time to a sentence that sets a room or plays a scene, and the bridge fades there by itself. `over 30 minutes`, `over 15m`, `in 5 seconds` and `for 2 minutes` all mean the length of the fade. So `turn the kitchen on for 2 minutes` turns it on slowly, and does not turn it off again.

The time can be in seconds, minutes or hours, up to 100 minutes. A longer one is an error, and nothing changes. Small numbers can be words, as in `over ten minutes` or `over half an hour`. An effect has its own length, so a time in that sentence does nothing.

The command ends when the fade starts. The next change to the same lamps ends the fade.

## Exit codes and errors

The code tells a script what kind of failure it was, and `code` in the error line gives the reason.

| Exit code | Meaning |
| --- | --- |
| `0` | Done |
| `1` | It failed: `runtime`, `no_bridge`, `not_paired`, `pair_rejected`, `pair_timeout` or `bridge_error` |
| `2` | The command is missing, unknown or incomplete: `usage` |

_Table 7. Exit codes. A bad option, such as `--brightness 101`, is a `runtime` error with code 1._

Before pairing, `lights` fails like this:

```text
{"_schema":{"id":"better-hue-lights.cli.error","version":"1.0.0"},"kind":"error","code":"not_paired","message":"pair with the bridge before listing lights"}
```

_Listing 3. Observed output of `bun src/cli.ts lights` with no key stored. With `--human`, only the message is printed._

The [test plan](test-plan.md) links these rules to tests.
