import type { House } from "../../src/house.ts";
import type { HueSession } from "../../src/hue-session.ts";

/** A kitchen with one lamp at 70 percent, in place of the bridge. `sent` hears each brightness the lamp is sent. The bridge warns about its group. */
export function oneLampSession(sent: (brightness: number) => void): HueSession {
  const house: House = {
    homeGroupedLightId: null,
    rooms: [{ id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] }],
    lights: [{ id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable", gamut: null, gamutType: null, effects: [], activeEffect: null, reachable: true }],
    scenes: [],
  };
  return {
    credentials: { bridgeHost: "", bridgeId: "", applicationKey: "", clientKey: "" },
    request: async (call) => {
      if (call.path.includes("grouped_light")) return JSON.stringify({ errors: [{ description: "Counter may not have followed" }], data: [] });
      sent((JSON.parse(call.body ?? "{}") as { dimming: { brightness: number } }).dimming.brightness);
      return "{}";
    },
    snapshot: async () => house,
    refreshLights: async () => house,
  };
}
