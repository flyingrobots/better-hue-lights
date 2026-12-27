import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli.ts";
import type { CliDeps } from "../src/ports.ts";
import { createControlRig } from "./support/controls.ts";

const started = { room: "Kitchen", animation: "breathe", status: "started" };

function rig(finishEffect: () => Promise<void>) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const unused = () => Promise.reject(new Error("not used"));
  const deps: CliDeps = {
    stdout: (line) => void stdout.push(line),
    stderr: (line) => void stderr.push(line),
    configDir: "",
    hostname: "test-host",
    now: () => 0,
    sleep: async () => undefined,
    locateBridges: unused,
    request: unused,
    readCredentials: () => null,
    writeCredentials: unused,
    executeText: async () => started,
    finishEffect,
  };
  return { stdout, stderr, run: () => runCli(["command", "animate the kitchen with breathe"], deps) };
}

/** The command line as a program of its own, with one lamp in place of the bridge. */
function start(args: string[], env: Record<string, string> = {}) {
  return Bun.spawn(["bun", join(import.meta.dir, "support", "effect-command.ts"), ...args], {
    env: { ...process.env, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "better-hue-lights-effect-")), ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
}

describe("an effect started from the command line", () => {
  test("is reported at once, and the command ends only when the effect does", async () => {
    const order: string[] = [];
    const cli = rig(async () => {
      order.push(`waiting after ${cli.stdout.length} line`);
      await Promise.resolve();
      order.push("effect ended");
    });
    const code = await cli.run();
    order.push(`exit ${code}`);
    expect(order).toEqual(["waiting after 1 line", "effect ended", "exit 0"]);
    expect(cli.stdout.map((line) => (JSON.parse(line) as { result: unknown }).result)).toEqual([started]);
  });

  test("that is cut short is an error line and exit code 1", async () => {
    const cli = rig(() => Promise.reject(new Error("bridge did not answer")));
    expect(await cli.run()).toBe(1);
    expect(cli.stderr.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({ kind: "error", code: "runtime", message: "bridge did not answer" }),
    ]);
  });

  // Oracle: the lamp was at 70 before, and the last thing it is sent is 70.
  test.concurrent.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("puts its lamps back on %s", async (signal) => {
    const child = start(["command", "animate the kitchen with breathe"]);
    let seen = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      const running = seen.includes("lamp 82");
      seen += chunk;
      // The second step shows that the effect outlived the line that reports it.
      if (!running && seen.includes("lamp 82")) child.kill(signal);
    }
    const lamp = seen.split("\n").filter((line) => line.startsWith("lamp "));
    expect({ lamp, code: await child.exited, stderr: await new Response(child.stderr).text() }).toEqual({ lamp: ["lamp 28", "lamp 82", "lamp 70"], code: 0, stderr: "" });
  });
});

describe("a signal from the command line", () => {
  test.concurrent("leaves the lamp as it was", async () => {
    const child = start(["signal", "counter", "--pulses", "1"]);
    const [out, line = ""] = (await new Response(child.stdout).text()).split(/\n(?=\{)/);
    expect([out, await child.exited]).toEqual(["lamp 80\nlamp 10\nlamp 70", 0]);
    expect(JSON.parse(line)).toMatchObject({ kind: "signal", target: "Counter", status: "done" });
  });

  test.concurrent("is cut short by Ctrl-C, and still leaves the lamp as it was", async () => {
    const child = start(["signal", "counter", "--pulses", "4"]);
    let seen = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      if (seen === "") child.kill("SIGINT");
      seen += chunk;
    }
    expect(seen.split("\n").slice(0, 2)).toEqual(["lamp 80", "lamp 70"]);
    expect([JSON.parse(seen.split("\n")[2] ?? ""), await child.exited]).toMatchObject([{ kind: "signal", status: "cancelled" }, 0]);
  });
});

// Oracle: the program's own lamp is never sent anything, and it ends while the effect runs on in the server.
test.concurrent("with a web server running, an effect runs there and the command does not wait for it", async () => {
  const rig = createControlRig("server");
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => rig.fetch(request.url, { method: request.method, ...(request.method === "GET" ? {} : { body: await request.text() }) }) });
  const child = start(["command", "animate the kitchen with ember"], { BETTER_HUE_LIGHTS_URL: String(server.url) });
  const out = await new Response(child.stdout).text();
  expect([await child.exited, await new Response(child.stderr).text()]).toEqual([0, ""]);
  await server.stop(true);
  expect(out).not.toContain("lamp ");
  expect(JSON.parse(out)).toMatchObject({ kind: "command_result", result: { room: "Kitchen", animation: "ember", status: "started" } });
  expect(rig.owner.effects.status()?.room).toBe("Kitchen");
});
