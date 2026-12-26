import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HouseScene } from "../src/house.ts";
import { bakeMissingThumbs, ensureSceneThumb, sceneSignature, THUMB_SHADER_VERSION, thumbPath, thumbUrl } from "../src/scene-thumbs.ts";

const warm: HouseScene = {
  id: "scene-relax",
  name: "Relax",
  roomId: "room-living",
  roomName: "Living room",
  colors: ["rgb(255 160 38)"],
  allocation: [{ css: "rgb(255 160 38)", hex: "#ffa026", percent: 100, lights: 3, kelvin: null, label: "Warm Amber" }],
  brightness: 56,
  mirek: null,
  active: false,
  hasPalette: false,
  dynamic: false,
};

describe("scene thumbnail signature", () => {
  test("stays the same when only the scene name changes", () => {
    const renamed = { ...warm, name: "Evening" };
    expect(sceneSignature(warm)).toBe(sceneSignature(renamed));
    expect(sceneSignature(warm)).toMatch(/^[0-9a-f]{16}$/);
    expect(thumbUrl(warm)).toBe(`/api/scenes/scene-relax/thumb?sig=${sceneSignature(warm)}`);
    expect(THUMB_SHADER_VERSION).toBe("cycles-v3");
  });

  test("changes when a cluster weight or the scene brightness changes", () => {
    const dimmer = sceneSignature({ ...warm, brightness: 20 });
    const recoloured = sceneSignature({
      ...warm,
      allocation: [{ css: "rgb(255 160 38)", hex: "#ffa026", percent: 40, lights: 3, kelvin: null, label: "Warm Amber" }],
    });
    expect(dimmer).not.toBe(sceneSignature(warm));
    expect(recoloured).not.toBe(sceneSignature(warm));
  });

  test("renders a missing thumbnail once for overlapping requests", async () => {
    const directory = await mkdtemp(join(tmpdir(), "hue-thumbs-"));
    const previous = process.env.BETTER_HUE_LIGHTS_THUMB_DIR;
    process.env.BETTER_HUE_LIGHTS_THUMB_DIR = directory;
    let renders = 0;
    const render = async (jobs: Array<{ outPath: string }>) => {
      renders += 1;
      for (const job of jobs) await Bun.write(job.outPath, webpBytes());
    };
    try {
      const [first, second] = await Promise.all([ensureSceneThumb(warm, render), ensureSceneThumb(warm, render)]);
      expect(first).toBe(second);
      expect(first).toBe(thumbPath(warm.id, sceneSignature(warm)));
      expect(renders).toBe(1);
      const baked = await bakeMissingThumbs([warm], render);
      expect(baked).toEqual({ baked: 0, present: 1 });
      expect(renders).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.BETTER_HUE_LIGHTS_THUMB_DIR;
      else process.env.BETTER_HUE_LIGHTS_THUMB_DIR = previous;
    }
  });
});

function webpBytes(): Uint8Array {
  return Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
}
