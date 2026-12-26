import { productionDeps, runCli } from "../../src/cli.ts";
import { executeCommand } from "../../src/control.ts";
import type { House } from "../../src/house.ts";
import type { HueSession } from "../../src/hue-session.ts";

// The real command line, with a house of one lamp in place of the bridge. It prints each brightness the lamp is sent.
const house: House = {
  homeGroupedLightId: null,
  rooms: [{ id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] }],
  lights: [{ id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable", gamut: null, gamutType: null, effects: [], reachable: true }],
  scenes: [],
};
const session: HueSession = {
  credentials: { bridgeHost: "", bridgeId: "", applicationKey: "", clientKey: "" },
  request: async (call) => {
    const { dimming } = JSON.parse(call.body ?? "{}") as { dimming: { brightness: number } };
    process.stdout.write(`lamp ${dimming.brightness}\n`);
    return "{}";
  },
  snapshot: async () => house,
  refreshLights: async () => house,
};

process.exit(await runCli(["command", "animate the kitchen with breathe"], { ...productionDeps(), executeText: (text) => executeCommand(session, text) }));
