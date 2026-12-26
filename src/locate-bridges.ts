import type { BridgeSighting } from "./ports.ts";
import { parseBrowseLine, parseLookup } from "./mdns-parse.ts";

export async function locateBridges(): Promise<BridgeSighting[]> {
  const browse = await runDnsSd(["-B", "_hue._tcp", "local."], 2500);
  const names = new Set<string>();
  for (const line of browse.split("\n")) {
    const hit = parseBrowseLine(line);
    if (hit !== null) names.add(hit.instanceName);
  }

  const sightings: BridgeSighting[] = [];
  for (const instanceName of names) {
    const lookup = await runDnsSd(["-L", instanceName, "_hue._tcp", "local."], 1500);
    const service = parseLookup(lookup);
    if (service === null) continue;
    sightings.push({
      name: instanceName,
      host: service.host,
      bridgeId: service.bridgeId,
      modelId: service.modelId,
    });
  }
  return sightings;
}

async function runDnsSd(args: string[], timeoutMs: number): Promise<string> {
  const proc = Bun.spawn(["dns-sd", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => {
    proc.kill();
  }, timeoutMs);
  try {
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    return stdout;
  } finally {
    clearTimeout(timer);
  }
}
