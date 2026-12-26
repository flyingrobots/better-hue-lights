import { beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const script = join(root, "scripts", "deploy.sh");

/**
 * Stands in for ssh, rsync, curl and bun: records its name, HOME and arguments as one JSON line.
 * The last step's `bun -e` runs for real, on the house that the curl stand-in prints. It is not
 * recorded, because it starts at the same time as that curl and either could come first.
 */
const standIn = `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const { basename } = require("node:path");
const name = basename(process.argv[1]);
const args = process.argv.slice(2);
if (name === "bun" && args[0] === "-e") process.exit(Bun.spawnSync([process.execPath, ...args], { stdio: ["inherit", "inherit", "inherit"] }).exitCode);
appendFileSync(process.env.CALLS, JSON.stringify({ name, home: process.env.HOME, args }) + "\\n");
if (name === "curl" && args.at(-1).endsWith("/api/house")) console.log('{"rooms":[1],"lights":[1,2],"scenes":[1,2,3]}');
`;

const settings = {
  BETTER_HUE_LIGHTS_LOGIN_HOME: tmpdir(),
  BETTER_HUE_LIGHTS_SSH_TARGET: "hue-server",
  BETTER_HUE_LIGHTS_SSH_HOST: "192.0.2.10",
  BETTER_HUE_LIGHTS_SSH_HOST_KEY_ALIAS: "hue-server-key",
  BETTER_HUE_LIGHTS_REMOTE_ROOT: "/srv/better-hue-lights",
  BETTER_HUE_LIGHTS_SITE_URL: "https://hue.example.ts.net",
};
const names = Object.keys(settings) as (keyof typeof settings)[];

describe("deploy settings", () => {
  test("a missing file is named, and nothing runs", async () => {
    const run = await deploy(null);
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toBe(`deploy refused: ${run.envFile} does not exist. Copy scripts/deploy.env.example there and fill it in.\n`);
    expect(run.calls).toEqual([]);
  });

  test("the file is found in the home folder by default", async () => {
    const run = await deploy(settings, { inHome: true });
    expect(run.exitCode).toBe(0);
    expect(run.calls.filter((call) => call.name === "curl")[0]?.args.at(-1)).toBe("https://hue.example.ts.net/");
  });

  test.each(names)("a file without %s is refused, and nothing runs", async (name) => {
    const { [name]: _, ...rest } = settings;
    const run = await deploy(rest);
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain(name);
    expect(run.calls).toEqual([]);
  });

  test.each(names)("an empty %s is refused, and nothing runs", async (name) => {
    const run = await deploy({ ...settings, [name]: "" });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain(name);
    expect(run.calls).toEqual([]);
  });

  test("a setting left out of the file is not taken from the environment", async () => {
    const { BETTER_HUE_LIGHTS_REMOTE_ROOT, ...rest } = settings;
    const run = await deploy(rest, { env: { BETTER_HUE_LIGHTS_REMOTE_ROOT } });
    expect(run.exitCode).not.toBe(0);
    expect(run.calls).toEqual([]);
  });

  // rsync --delete empties folders below this one, so a path that is not the app's own folder is refused.
  test.each(["/", "/srv", "srv/better-hue-lights", "/srv/better-hue-lights/", "/srv/my apps/better-hue-lights", "/srv/$(id)/better-hue-lights"])("the remote folder %p is refused, and nothing runs", async (path) => {
    const run = await deploy({ ...settings, BETTER_HUE_LIGHTS_REMOTE_ROOT: path });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain("BETTER_HUE_LIGHTS_REMOTE_ROOT");
    expect(run.calls).toEqual([]);
  });

  // The three SSH values are joined into one rsync -e string, which splits on spaces.
  test.each(["BETTER_HUE_LIGHTS_SSH_TARGET", "BETTER_HUE_LIGHTS_SSH_HOST", "BETTER_HUE_LIGHTS_SSH_HOST_KEY_ALIAS"] as const)("a space in %s is refused, and nothing runs", async (name) => {
    const run = await deploy({ ...settings, [name]: "hue server" });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain(name);
    expect(run.calls).toEqual([]);
  });
});

describe("a deploy with complete settings", () => {
  let run: Awaited<ReturnType<typeof deploy>>;
  beforeAll(async () => {
    run = await deploy(settings);
  });

  test("builds before it copies, restarts and checks the site", () => {
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
    const order = run.calls.map((call) => call.name).filter((name, index, all) => name !== all[index - 1]);
    expect(order).toEqual(["bun", "rsync", "ssh", "rsync", "ssh", "curl"]);
    expect(run.stdout).toBe("deployed rooms=1 lights=2 scenes=3\n");
  });

  test("deletes only inside the app's own folders on the server", () => {
    const deleting = run.calls.filter((call) => call.args.includes("--delete")).map((call) => call.args.at(-1));
    expect(deleting).toEqual(["src", "certs", "schemas", "web/dist"].map((folder) => `hue-server:/srv/better-hue-lights/${folder}/`));
  });

  test("reaches the server with the configured host, key alias and login folder", () => {
    const remote = run.calls.filter((call) => call.name === "ssh" || call.name === "rsync");
    expect(remote).toHaveLength(8);
    for (const call of remote) {
      expect(call.home).toBe(settings.BETTER_HUE_LIGHTS_LOGIN_HOME);
      expect(call.args.join(" ")).toContain("-o HostName=192.0.2.10 -o HostKeyAlias=hue-server-key -o BatchMode=yes");
    }
  });

  test("checks the configured site", () => {
    const urls = run.calls.filter((call) => call.name === "curl").map((call) => call.args.at(-1));
    expect(urls).toEqual(["https://hue.example.ts.net/", "https://hue.example.ts.net/api/house"]);
  });
});

test("the example file is a complete, usable set of settings", async () => {
  const run = await deploy(await readFile(join(root, "scripts", "deploy.env.example"), "utf8"));
  expect(run.stderr).toBe("");
  expect(run.exitCode).toBe(0);
});

interface Call {
  name: string;
  home: string;
  args: string[];
}

/** Runs the script on `file`, with stand-ins ahead of the system tools and no inherited environment. */
async function deploy(file: Record<string, string> | string | null, options: { inHome?: boolean; env?: Record<string, string> } = {}) {
  const home = await mkdtemp(join(tmpdir(), "hue-deploy-"));
  const bin = join(home, "bin");
  await mkdir(bin);
  for (const name of ["ssh", "rsync", "curl", "bun"]) {
    await writeFile(join(bin, name), standIn);
    await chmod(join(bin, name), 0o755);
  }
  const envFile = options.inHome ? join(home, ".config", "better-hue-lights", "deploy.env") : join(home, "settings.env");
  if (file !== null) {
    await mkdir(join(envFile, ".."), { recursive: true });
    await writeFile(envFile, typeof file === "string" ? file : Object.entries(file).map(([name, value]) => `${name}='${value}'\n`).join(""));
  }
  const calls = join(home, "calls");
  await writeFile(calls, "");
  const child = Bun.spawn(["/bin/bash", script], {
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, CALLS: calls, ...(options.inHome ? {} : { BETTER_HUE_LIGHTS_DEPLOY_ENV: envFile }), ...options.env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const lines = (await readFile(calls, "utf8")).split("\n").filter(Boolean);
  return { envFile, stdout, stderr, exitCode, calls: lines.map((line) => JSON.parse(line) as Call) };
}
