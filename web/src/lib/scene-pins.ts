/** Pinned scene ids for each room id. */
export type ScenePins = Record<string, string[]>;

export type SceneFilter = { query: string; pinnedOnly: boolean; pins: readonly string[] };

export function togglePin(pins: ScenePins, roomId: string, sceneId: string): ScenePins {
  const { [roomId]: current = [], ...others } = pins;
  const next = current.includes(sceneId) ? current.filter((id) => id !== sceneId) : [...current, sceneId];
  return next.length === 0 ? others : { ...others, [roomId]: next };
}

/** Moves pinned scenes to the front. Both groups keep the order they came in, not the order they were pinned. */
export function pinnedFirst<T extends { id: string }>(scenes: readonly T[], pins: readonly string[]): T[] {
  const pinned = new Set(pins);
  return [...scenes.filter((scene) => pinned.has(scene.id)), ...scenes.filter((scene) => !pinned.has(scene.id))];
}

export function filterScenes<T extends { id: string; name: string }>(scenes: readonly T[], filter: SceneFilter): T[] {
  const query = filter.query.trim().toLowerCase();
  return scenes.filter((scene) => scene.name.toLowerCase().includes(query) && (!filter.pinnedOnly || filter.pins.includes(scene.id)));
}

export function parseScenePins(raw: string | null): ScenePins {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string[]] => isIdList(entry[1])));
  } catch {
    return {};
  }
}

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}
