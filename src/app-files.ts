import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** Serves the built page from `dist`. Any path that is not a file gets the page itself. */
export async function serveApp(request: Request, dist: string): Promise<Response> {
  if (!existsSync(dist)) {
    return new Response("web build is missing; run bun run web:build", { status: 503 });
  }
  const { pathname } = new URL(request.url);
  if (pathname.includes("..")) return new Response("not found", { status: 404 });
  const filePath = join(dist, pathname);
  if (await isFile(filePath)) {
    return new Response(await readFile(filePath), { headers: { "content-type": contentType(filePath) } });
  }
  const indexPath = join(dist, "index.html");
  if (await isFile(indexPath)) {
    return new Response(await readFile(indexPath), { headers: { "content-type": contentType(indexPath) } });
  }
  return new Response("not found", { status: 404 });
}

async function isFile(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

function contentType(path: string): string {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
  return "application/octet-stream";
}
