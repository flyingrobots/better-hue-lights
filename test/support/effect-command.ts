import { productionDeps, runCli } from "../../src/cli.ts";
import { executeCommand } from "../../src/control.ts";
import { oneLampSession } from "./one-lamp.ts";

// The real command line, with one lamp in place of the bridge. It prints each brightness the lamp is sent.
const session = oneLampSession((brightness) => process.stdout.write(`lamp ${brightness}\n`));
process.exit(await runCli(["command", "animate the kitchen with breathe"], { ...productionDeps(), executeText: (text) => executeCommand(session, text) }));
