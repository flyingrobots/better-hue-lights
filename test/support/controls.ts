import { directControl } from "../../src/direct-control.ts";
import type { HueControl } from "../../src/hue-control.ts";
import { serverControl, type ClientPorts } from "../../src/server-client.ts";
import { createSpaces, type Space } from "../../src/space-mode.ts";
import { createSpaceUndo } from "../../src/space-undo.ts";
import type { PatternRecipe } from "../../src/spatial-recipes.ts";
import { handleApi } from "../../src/web-api.ts";
import { createSpatialRig, type BridgeOptions, type SpatialRig } from "./spatial-bridge.ts";

const SPACES: Space[] = [
  { id: "off", title: "All off", detail: "Turn every light off.", actions: [{ home: true, on: false }] },
  { id: "evening", title: "Evening", detail: "Kitchen at 30 percent.", actions: [{ roomId: "room-kitchen", on: true, brightness: 30 }] },
];

export type ControlRig = SpatialRig & {
  control: HueControl;
  /** The real API in place of a web server, on the same lamps. */
  fetch: ClientPorts["fetch"];
  /** Each request the API got. */
  asked: string[];
  /** Each recipe the API showed on its two made-up pages. */
  shown: PatternRecipe[];
};

/** One way to control the stand-in house: in this process, or through the API. */
export function createControlRig(kind: "direct" | "server", options: BridgeOptions = {}): ControlRig {
  const rig = createSpatialRig(options);
  const asked: string[] = [];
  const shown: PatternRecipe[] = [];
  const { patterns } = rig;
  const spaces = createSpaces({ read: async () => SPACES, write: async () => undefined });
  const spaceUndo = createSpaceUndo();
  const fetch: ClientPorts["fetch"] = async (url, init) => {
    asked.push(`${init.method} ${new URL(url).pathname}`);
    const response = await handleApi(new Request(url, init), { session: () => rig.session, lamps: rig.owner, spaces, spaceUndo, patterns, preview: (recipe) => (shown.push(recipe), 2) });
    return response ?? new Response("not found", { status: 404 });
  };
  const control =
    kind === "direct"
      ? directControl({ open: () => rig.session, lamps: rig.owner, spaces, spaceUndo, patterns })
      : serverControl("http://127.0.0.1:4527", { fetch, timeout: () => new AbortController().signal });
  return { ...rig, control, fetch, asked, shown };
}
