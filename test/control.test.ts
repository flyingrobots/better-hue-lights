import { describe, expect, test } from "bun:test";
import { executeCommand, recallScene, setRoom } from "../src/control.ts";
import { createSpatialRig, type SpatialRig } from "./support/spatial-bridge.ts";

// The path that agents, the command line and typed commands use.
async function during(animation: "breathe" | "ember"): Promise<SpatialRig> {
  const rig = createSpatialRig();
  await rig.owner.startEffect(rig.session, "Living room", animation);
  await rig.clock.advance(100);
  rig.log.length = 0;
  return rig;
}

describe("changes by name", () => {
  // Oracle: the request is the last thing the bridge hears.
  test.each([
    ["setting its room", async ({ owner, session }: SpatialRig) => setRoom(owner, session, await session.snapshot(), "Living room", false, undefined), "write group-room-living"],
    ["a scene in its room", async ({ owner, session }: SpatialRig) => recallScene(owner, session, await session.snapshot(), "Relax", "Living room"), "write scene-1"],
  ])("%s ends the effect first", async (_name, change, last) => {
    const rig = await during("breathe");
    await change(rig);
    expect(rig.log.slice(0, 4).sort()).toEqual(["write lamp-a", "write lamp-b", "write lamp-c", "write plug-p"]);
    expect(rig.log.slice(4)).toEqual([last]);
    expect(rig.effects.status()).toBeNull();
  });

  test("a typed stop says which lamps are not back", async () => {
    const rig = await during("ember");
    rig.trouble["lamp-a"] = "refuses";
    rig.trouble["lamp-b"] = "warns";
    expect(await executeCommand(rig.owner, rig.session, "stop")).toEqual({ status: "stopped", warnings: ["bridge returned HTTP 503", "lamp-b may not have followed"] });
  });

  test("a brightness turns the room on, and a warning from the bridge is in the result", async () => {
    const { owner, session, trouble, writes } = createSpatialRig();
    trouble["group-room-living"] = "warns";
    expect(await setRoom(owner, session, await session.snapshot(), "Living room", undefined, 30)).toEqual({ room: "Living room", on: true, brightness: 30, warnings: ["group-room-living may not have followed"] });
    expect(writes.map(({ body }) => body)).toEqual([{ dynamics: { duration: 400 }, on: { on: true }, dimming: { brightness: 30 } }]);
  });

  test("a scene the bridge warns about still counts as played, with the warning", async () => {
    const { owner, session, trouble } = createSpatialRig();
    trouble["scene-1"] = "warns";
    expect(await recallScene(owner, session, await session.snapshot(), "Relax", "Living room")).toEqual({ scene: "Relax", room: "Living room", warnings: ["scene-1 may not have followed"] });
  });

  test("without trouble there are no warnings", async () => {
    const { owner, session } = createSpatialRig();
    expect(await executeCommand(owner, session, "turn the living room off")).toEqual({ room: "Living room", on: false, brightness: null, warnings: [] });
    expect(await executeCommand(owner, session, "play relax in the living room")).toEqual({ scene: "Relax", room: "Living room", warnings: [] });
  });

  test("a room without a group is refused, and its effect goes on", async () => {
    const rig = await during("breathe");
    const house = await rig.session.snapshot();
    const loose = { ...house, rooms: house.rooms.map((room) => ({ ...room, groupedLightId: null })) };
    await expect(setRoom(rig.owner, rig.session, loose, "Living room", false, undefined)).rejects.toThrow("Living room has no grouped light");
    expect(rig.effects.status()?.animation).toBe("breathe");
    expect(rig.log).toEqual([]);
  });

  test("a scene that does not exist leaves the running effect alone", async () => {
    const rig = await during("breathe");
    await expect(recallScene(rig.owner, rig.session, await rig.session.snapshot(), "Bright", "Living room")).rejects.toThrow("Bright");
    expect(rig.effects.status()?.animation).toBe("breathe");
  });

  test("a typed stop answers once the lamps are back", async () => {
    const rig = await during("ember");
    expect(await executeCommand(rig.owner, rig.session, "stop")).toEqual({ status: "stopped", warnings: [] });
    expect(rig.log).toHaveLength(4);
    expect(await executeCommand(rig.owner, rig.session, "stop")).toEqual({ status: "idle", warnings: [] });
  });
});
