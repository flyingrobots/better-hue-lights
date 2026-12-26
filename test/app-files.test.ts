import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveApp } from "../src/app-files.ts";

async function build(files: Record<string, string>): Promise<string> {
  const dist = await mkdtemp(join(tmpdir(), "hue-app-"));
  await mkdir(join(dist, "assets"));
  for (const [path, text] of Object.entries(files)) await writeFile(join(dist, path), text);
  return dist;
}

async function get(dist: string, path: string): Promise<[status: number, type: string | null, text: string]> {
  const response = await serveApp(new Request(`http://hue.local${path}`), dist);
  return [response.status, response.headers.get("content-type"), await response.text()];
}

const page = [200, "text/html; charset=utf-8", "the page"] as const;
const files = { "index.html": "the page", "assets/app.js": "code" };

describe("app files", () => {
  test("serves a built file with its type", async () => {
    expect(await get(await build(files), "/assets/app.js")).toEqual([200, "text/javascript; charset=utf-8", "code"]);
  });

  test.each(["/", "/rooms", "/assets", "/assets/", "/assets/app.js/more"])("answers %s with the page", async (path) => {
    expect(await get(await build(files), path)).toEqual([...page]);
  });

  test("says when the page was never built", async () => {
    expect((await get(join(tmpdir(), "hue-app-never-built"), "/"))[0]).toBe(503);
  });

  test("a build without a page is not found", async () => {
    expect((await get(await build({}), "/assets"))[0]).toBe(404);
  });
});
