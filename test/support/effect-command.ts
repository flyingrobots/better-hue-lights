import { productionDeps, runCli } from "../../src/cli.ts";
import { oneLampSession } from "./one-lamp.ts";
import { needServerUrl } from "./server-url.ts";

needServerUrl();

// The real command line, with one lamp in place of the bridge. It prints each brightness the lamp is sent.
const session = oneLampSession((brightness) => process.stdout.write(`lamp ${brightness}\n`));
process.exit(await runCli(process.argv.slice(2), productionDeps(() => session)));
