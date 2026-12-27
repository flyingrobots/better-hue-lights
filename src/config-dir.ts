import { homedir } from "node:os";
import { join } from "node:path";

export function defaultConfigDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  const root = xdg !== undefined && xdg.length > 0 ? xdg : join(homedir(), ".config");
  return join(root, "better-hue-lights");
}

export function credentialsPath(configDir = defaultConfigDir()): string {
  return join(configDir, "credentials.json");
}

export function spacesPath(configDir = defaultConfigDir()): string {
  return join(configDir, "spaces.json");
}

export function floorplanPath(configDir = defaultConfigDir()): string {
  return join(configDir, "floorplan.json");
}

export function patternsPath(configDir = defaultConfigDir()): string {
  return join(configDir, "patterns.json");
}

export function healthDiaryPath(configDir = defaultConfigDir()): string {
  return join(configDir, "health-diary.jsonl");
}
