import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = join(import.meta.dirname, "..", "src", "scene-thumbs.ts");

/** Stands in for Blender: writes `image` to each job's outPath, or fails the way Blender does. */
const fakeBlender = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
if (process.env.FAKE_BLENDER_FAILS) {
  console.error("scene thumbnail render failed: no light");
  process.exit(1);
}
const jobs = process.argv.at(-1) === "-" ? readFileSync(0, "utf8") : process.argv.at(-1);
for (const job of JSON.parse(jobs)) writeFileSync(job.outPath, "image");
`;

const render = `
import { ensureSceneThumb } from ${JSON.stringify(source)};
const scene = { id: "scene-relax", name: "Relax", roomId: null, roomName: null, colors: Array(Number(process.env.COLORS ?? 1)).fill("rgb(255 160 38)"), allocation: [], brightness: 56, mirek: null, active: false, hasPalette: false, dynamic: false };
await ensureSceneThumb(scene).catch((error) => { console.error(error.message); process.exit(1); });
`;

// The deployed service runs the server with Node, where the Bun global does not exist.
describe("rendering a thumbnail under Node", () => {
  test("writes the missing image", async () => {
    const run = await renderUnderNode({});
    expect(run.stderr).toBe("");
    expect(run.files).toHaveLength(1);
  });

  // Oracle: macOS allows 1 MiB of arguments, and Linux 128 KiB in one of them.
  test("a job list too long for a command line still renders", async () => {
    const run = await renderUnderNode({ COLORS: "100000" });
    expect(run.stderr).toBe("");
    expect(run.files).toHaveLength(1);
  });

  // The long list is still being written when Blender exits, and that broken pipe must not end the server.
  test.each(["1", "100000"])("reports what Blender said when it fails without reading its %s colors", async (colors) => {
    const run = await renderUnderNode({ FAKE_BLENDER_FAILS: "1", COLORS: colors });
    expect(run.stderr.trim()).toBe("scene thumbnail render failed: no light");
    expect(run.files).toEqual([]);
  });
});

async function renderUnderNode(extra: Record<string, string>): Promise<{ stderr: string; files: string[] }> {
  const root = await mkdtemp(join(tmpdir(), "hue-render-"));
  const blender = join(root, "blender");
  const thumbs = join(root, "thumbs");
  await Bun.write(blender, fakeBlender);
  await chmod(blender, 0o755);
  const child = Bun.spawn(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "--eval", render], {
    env: { PATH: process.env.PATH ?? "", HOME: root, BETTER_HUE_LIGHTS_BLENDER: blender, BETTER_HUE_LIGHTS_THUMB_DIR: thumbs, ...extra },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  return { stderr, files: await readdir(thumbs) };
}
