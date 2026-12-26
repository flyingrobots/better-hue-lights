import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli.ts";
import type { CliDeps } from "../src/ports.ts";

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
    writeCredentials: () => undefined,
    executeText: async () => started,
    finishEffect,
  };
  return { stdout, stderr, run: () => runCli(["command", "animate the kitchen with breathe"], deps) };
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
    const child = Bun.spawn(["bun", join(import.meta.dir, "support", "effect-command.ts")], {
      env: { ...process.env, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "better-hue-lights-effect-")) },
      stdout: "pipe",
      stderr: "pipe",
    });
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
