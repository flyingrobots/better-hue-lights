import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { defaultConfigDir } from "./config-dir.ts";
import type { HouseScene } from "./house.ts";

export const THUMB_SHADER_VERSION = "cycles-v3";

export type ThumbJob = {
  id: string;
  sig: string;
  outPath: string;
  brightness: number | null;
  mirek: number | null;
  colors: string[];
  allocation: Array<{ css: string; percent: number }>;
};

export type ThumbRenderer = (jobs: ThumbJob[]) => Promise<void>;

const renderWaiters: Array<() => void> = [];
let rendering = false;
const inflight = new Map<string, Promise<string>>();

export function sceneSignature(scene: Pick<HouseScene, "brightness" | "allocation" | "colors" | "mirek">): string {
  const payload = {
    version: THUMB_SHADER_VERSION,
    brightness: scene.brightness,
    allocation: scene.allocation.map((entry) => ({ css: entry.css, percent: entry.percent })),
    fallback: scene.allocation.length === 0 ? { colors: scene.colors, mirek: scene.mirek } : null,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

export function thumbUrl(scene: HouseScene): string {
  return `/api/scenes/${encodeURIComponent(scene.id)}/thumb?sig=${sceneSignature(scene)}`;
}

export function thumbDirectory(): string {
  const override = process.env.BETTER_HUE_LIGHTS_THUMB_DIR;
  if (override !== undefined && override.length > 0) return override;
  return join(defaultConfigDir(), "thumbs");
}

export function thumbPath(sceneId: string, sig: string): string {
  return join(thumbDirectory(), `${sceneId}-${sig}.webp`);
}

export async function readThumbFile(path: string): Promise<{ bytes: Buffer; type: string } | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size === 0) return null;
    const bytes = await readFile(path);
    return { bytes, type: imageType(bytes) };
  } catch {
    return null;
  }
}

export async function ensureSceneThumb(scene: HouseScene, render: ThumbRenderer = renderWithBlender): Promise<string> {
  const sig = sceneSignature(scene);
  const path = thumbPath(scene.id, sig);
  const existing = await readThumbFile(path);
  if (existing !== null) return path;
  const pending = inflight.get(path);
  if (pending !== undefined) return pending;
  const job = renderMissing([sceneJob(scene, sig, path)], render).then(() => path);
  inflight.set(path, job);
  try {
    return await job;
  } finally {
    inflight.delete(path);
  }
}

export async function bakeMissingThumbs(
  scenes: readonly HouseScene[],
  render: ThumbRenderer = renderWithBlender,
): Promise<{ baked: number; present: number }> {
  const missing: ThumbJob[] = [];
  let present = 0;
  for (const scene of scenes) {
    const sig = sceneSignature(scene);
    const path = thumbPath(scene.id, sig);
    if ((await readThumbFile(path)) !== null) present += 1;
    else missing.push(sceneJob(scene, sig, path));
  }
  if (missing.length > 0) await renderMissing(missing, render);
  return { baked: missing.length, present };
}

export function blenderExecutable(): string {
  const candidates = [
    process.env.BETTER_HUE_LIGHTS_BLENDER,
    "/Applications/Blender.app/Contents/MacOS/Blender",
    "/opt/homebrew/bin/blender",
  ];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate.length > 0 && existsSync(candidate)) return candidate;
  }
  throw new Error("Blender is not installed");
}

export function renderScriptPath(): string {
  return join(import.meta.dirname, "..", "scripts", "render-scene-thumb.py");
}

async function renderMissing(jobs: ThumbJob[], render: ThumbRenderer): Promise<void> {
  await mkdir(thumbDirectory(), { recursive: true });
  await withRenderLock(async () => {
    const missing: ThumbJob[] = [];
    for (const job of jobs) {
      if ((await readThumbFile(job.outPath)) === null) missing.push(job);
    }
    if (missing.length > 0) await render(missing);
  });
  for (const job of jobs) {
    if ((await readThumbFile(job.outPath)) === null) throw new Error(`thumbnail missing after render: ${job.id}`);
  }
}

async function withRenderLock(work: () => Promise<void>): Promise<void> {
  while (rendering) {
    await new Promise<void>((resolve) => {
      renderWaiters.push(resolve);
    });
  }
  rendering = true;
  try {
    await work();
  } finally {
    rendering = false;
    const next = renderWaiters.shift();
    if (next !== undefined) next();
  }
}

/** Uses node:child_process because the deployed service runs under Node, which has no Bun.spawn. */
async function renderWithBlender(jobs: ThumbJob[]): Promise<void> {
  const args = ["--background", "--factory-startup", "--python-exit-code", "1", "--python", renderScriptPath(), "--", "-"];
  const options = { timeout: 180_000 + jobs.length * 8_000, maxBuffer: 64 * 1024 * 1024 };
  await new Promise<void>((resolve, reject) => {
    const child = execFile(blenderExecutable(), args, options, (error, _stdout, stderr) => {
      if (error === null) resolve();
      else reject(new Error(stderr.trim() || `Blender exited ${error.code ?? error.signal}`));
    });
    // Blender may exit before it has read everything. The callback above reports why, and this broken pipe adds nothing.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(JSON.stringify(jobs));
  });
}

function sceneJob(scene: HouseScene, sig: string, outPath: string): ThumbJob {
  return {
    id: scene.id,
    sig,
    outPath,
    brightness: scene.brightness,
    mirek: scene.mirek,
    colors: scene.colors,
    allocation: scene.allocation.map((entry) => ({ css: entry.css, percent: entry.percent })),
  };
}

function imageType(bytes: Buffer): string {
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  return "application/octet-stream";
}
