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

  test("a scene that does not exist leaves the running effect alone", async () => {
    const rig = await during("breathe");
    await expect(recallScene(rig.owner, rig.session, await rig.session.snapshot(), "Bright", "Living room")).rejects.toThrow("Bright");
    expect(rig.effects.status()?.animation).toBe("breathe");
  });

  test("a typed stop answers once the lamps are back", async () => {
    const rig = await during("ember");
    expect(await executeCommand(rig.owner, rig.session, "stop")).toEqual({ status: "stopped" });
    expect(rig.log).toHaveLength(4);
    expect(await executeCommand(rig.owner, rig.session, "stop")).toEqual({ status: "idle" });
  });
});
