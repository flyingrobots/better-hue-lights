import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStages, fileFloorplan, type Floorplan, type Stage, resolveStage } from "../src/floorplan.ts";
import { fetchChannelLights, fetchEntertainmentAreas } from "../src/hue-session.ts";
import { createSpatialRig, LIVING_AREA, MIXED_AREA, type BridgeOptions } from "./support/spatial-bridge.ts";

async function stages(options: BridgeOptions = {}, plan: Floorplan = {}): Promise<Stage[]> {
  const { session } = createSpatialRig(options);
  return buildStages(await session.snapshot(), await fetchEntertainmentAreas(session), await fetchChannelLights(session), plan);
}

describe("floorplan stages", () => {
  test("list the areas, then the rooms, then the zones", async () => {
    expect((await stages()).map(({ kind, name, mode }) => [kind, name, mode])).toEqual([
      ["area", "Music area", "stream"],
      ["room", "Living room", "writes"],
      ["room", "Kitchen", "writes"],
      ["zone", "Both", "writes"],
    ]);
  });

  test("with no area, every room is still there", async () => {
    expect((await stages({ areas: [] })).map(({ name, mode }) => [name, mode])).toEqual([["Living room", "writes"], ["Kitchen", "writes"], ["Both", "writes"]]);
  });

  test("an area's dots are its channels, named and placed by the bridge", async () => {
    const [area] = await stages();
    expect(area).toMatchObject({ id: MIXED_AREA, areaId: MIXED_AREA, moved: false, lightIds: ["lamp-d", "lamp-a"] });
    expect(area?.points).toEqual([
      { id: "lamp-d", name: "The lamp-d", lightId: "lamp-d", channelId: 0, x: -0.9, y: 0.4, reachable: true },
      { id: "lamp-a", name: "The lamp-a", lightId: "lamp-a", channelId: 1, x: 0.8, y: -0.6, reachable: true },
    ]);
  });

  test("each segment of a gradient lamp is a dot of its own", async () => {
    const [area] = await stages({ areas: [LIVING_AREA] });
    expect(area?.points.map(({ id, channelId }) => [id, channelId])).toEqual([["lamp-c", 0], ["lamp-b", 2], ["lamp-a", 3], ["lamp-a:1", 4]]);
  });

  test("a channel whose lamp is unknown still gets a dot", async () => {
    const { session } = createSpatialRig();
    const [area] = buildStages(await session.snapshot(), await fetchEntertainmentAreas(session), new Map(), {});
    expect(area?.points.map(({ id, name, lightId }) => [id, name, lightId])).toEqual([["channel:0", "Channel 0", null], ["channel:1", "Channel 1", null]]);
  });

  // An area that reaches past the room would change lamps in other rooms.
  test("a room streams only through an area with exactly its lamps", async () => {
    const living = (await stages({ areas: [MIXED_AREA, LIVING_AREA] })).find(({ name }) => name === "Living room");
    expect(living).toMatchObject({ mode: "stream", areaId: LIVING_AREA });
    expect(living?.points.map(({ channelId }) => channelId)).toEqual([0, 2, 3, 4]);
  });

  test("a room's lamps start spread out, without its plugs", async () => {
    const living = (await stages()).find(({ name }) => name === "Living room");
    expect(living?.points.map(({ id }) => id)).toEqual(["lamp-a", "lamp-b", "lamp-c"]);
    const xs = living?.points.map(({ x }) => x) ?? [];
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(3);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(1);
  });

  test("a room with only plugs is left out", async () => {
    const house = await createSpatialRig().session.snapshot();
    const plugs = { ...house, lights: house.lights.filter(({ dimmable }) => !dimmable) };
    expect(buildStages(plugs, [], new Map(), {})).toEqual([]);
  });

  test("a stored position replaces only its own dot", async () => {
    const [area, living] = await stages({}, { [MIXED_AREA]: { "lamp-a": { x: 0, y: 0.1 }, gone: { x: 1, y: 1 } } });
    expect(area).toMatchObject({ moved: true });
    expect(area?.points.map(({ x, y }) => [x, y])).toEqual([[-0.9, 0.4], [0, 0.1]]);
    expect(living?.moved).toBe(false);
  });
});

describe("floorplan file", () => {
  test("keeps positions, private to this user", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "hue-floorplan-")), "nested", "floorplan.json");
    const file = fileFloorplan(path);
    expect(await file.read()).toBeNull();
    const plan = { room: { lamp: { x: -0.25, y: 1 } } };
    await file.write(plan);
    expect(await file.read()).toEqual(plan);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(plan);
    expect((await Bun.file(path).stat()).mode & 0o777).toBe(0o600);
  });

  test.each([["not JSON", "{"], ["a position outside the room", '{"room":{"lamp":{"x":4,"y":0}}}']])("names a damaged file with %s", async (_name, text) => {
    const path = join(await mkdtemp(join(tmpdir(), "hue-floorplan-")), "floorplan.json");
    await writeFile(path, text);
    await expect(fileFloorplan(path).read()).rejects.toThrow(`floorplan.json is damaged; fix or delete ${path}`);
  });
});

// Oracle: people name rooms, so a room wins, whatever order the stages come in.
test("a room comes before a zone and an entertainment area with the same name", () => {
  const stages = (["area", "zone", "room"] as const).map((kind) => ({ id: `the-${kind}`, name: "Living", kind }));
  expect(resolveStage("living", stages).id).toBe("the-room");
  expect(resolveStage("living", stages.slice(0, 2)).id).toBe("the-zone");
  expect(resolveStage("the-area", stages).id).toBe("the-area");
});
