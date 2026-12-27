import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Writes src/generated from spec/recipe.graphql, or with `check` only compares the two. It needs Rust, and nothing else in
 * this repository does.
 */

const SOURCE = "spec/recipe.graphql";
const root = fileURLToPath(new URL("..", import.meta.url));
const generated = join(root, "src/generated");

const [task, ...extra] = process.argv.slice(2);
if ((task !== "generate" && task !== "check") || extra.length > 0) {
  console.error(JSON.stringify({ kind: "error", problem: "expected one word: generate or check" }));
  process.exit(2);
}

const output = await mkdtemp(join(tmpdir(), "better-hue-lights-contracts-"));
const cargo = Bun.spawnSync(["cargo", "run", "--locked", "--quiet", "--", join(root, SOURCE), output], {
  // Cargo picks its toolchain from the folder it starts in.
  cwd: join(root, "tools/recipe-contract"),
  stderr: "pipe",
});
if (!cargo.success) {
  console.error(JSON.stringify({ kind: "error", problem: "the generator failed", detail: cargo.stderr.toString().trim() }));
  process.exit(1);
}

const files = (await readdir(output)).sort();
const stale: string[] = [];
for (const file of files) {
  const text = `// Generated from ${SOURCE}. Do not edit; run \`bun run contracts:generate\`.\n${await readFile(join(output, file), "utf8")}`;
  const current = await readFile(join(generated, file), "utf8").catch(() => null);
  if (text === current) continue;
  stale.push(file);
  if (task === "generate") await writeFile(join(generated, file), text);
}
const unknown = (await readdir(generated)).filter((file) => !files.includes(file));

console.log(JSON.stringify({ kind: "contracts", task, files, stale, unknown }));
if (unknown.length > 0 || (task === "check" && stale.length > 0)) process.exit(1);
