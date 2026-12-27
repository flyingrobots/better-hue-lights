import { readFile } from "node:fs/promises";
import { z } from "zod";
import { healthDiaryPath } from "./config-dir.ts";
import { summarizeLamp, type HealthReport, type SeenLamp, type Transition } from "./lamp-health.ts";
import { messageOf } from "./lamp-restore.ts";
import { appendPrivateFile, writePrivateFile } from "./private-file.ts";

export const MOST_KEPT = 2_000;
const MOST_RECENT = 50;

const transitionSchema = z.object({ at: z.iso.datetime(), lightId: z.string(), name: z.string(), reachable: z.boolean() }) satisfies z.ZodType<Transition>;

/** A text file with one entry on each line. */
export type DiaryStore = {
  /** Empty when there is no file yet. */
  read: () => Promise<string>;
  append: (text: string) => Promise<void>;
  replace: (text: string) => Promise<void>;
};

export type HealthDiary = {
  /** Notes each lamp whose connection is not what the diary said last. Resolves once that is stored. It never fails. */
  observe: (lamps: readonly SeenLamp[]) => Promise<void>;
  /** Asks no bridge. */
  report: () => Promise<HealthReport>;
};

export type HealthDiaryPorts = { store: DiaryStore; now: () => number; log: (message: string) => void };

/** Remembers when each lamp stopped and started to answer. A lamp it knows nothing about counts as one that answered. */
export function createHealthDiary({ store, now, log }: HealthDiaryPorts): HealthDiary {
  let entries: Transition[] = [];
  let unsaved: Transition[] = [];
  /** The file is not simply the entries before `unsaved`, so the next write has to replace it. */
  let stale = false;
  let readable = true;
  let seen: readonly SeenLamp[] | null = null;
  let saving: Promise<void> = Promise.resolve();
  const loaded = load();

  async function load(): Promise<void> {
    let text: string;
    try {
      text = await store.read();
    } catch (error) {
      readable = false;
      log(`could not read the health diary, so changes are kept in memory only: ${messageOf(error)}`);
      return;
    }
    const lines = text.split("\n").filter((line) => line !== "");
    entries = lines.flatMap((line) => parseLine(line) ?? []);
    const damaged = lines.length - entries.length;
    if (damaged > 0) log(`the health diary has ${damaged} ${damaged === 1 ? "line" : "lines"} that cannot be read`);
    // A crash can also cut off nothing but the end of the last line, and the next entry would land on the same one.
    stale = damaged > 0 || (text !== "" && !text.endsWith("\n"));
  }

  function note(lamps: readonly SeenLamp[], at: string): void {
    seen = lamps;
    const last = new Map(entries.map((entry) => [entry.lightId, entry.reachable]));
    const changed = lamps.flatMap(({ id, name, reachable }) => (reachable === null || reachable === (last.get(id) ?? true) ? [] : [{ at, lightId: id, name, reachable }]));
    if (changed.length === 0) return;
    unsaved.push(...changed);
    const all = [...entries, ...changed];
    entries = prune(all);
    if (entries.length < all.length) stale = true;
    saving = saving.then(save);
  }

  async function save(): Promise<void> {
    if (!readable || unsaved.length === 0) return;
    const added = unsaved;
    unsaved = [];
    const whole = stale;
    stale = false;
    try {
      await (whole ? store.replace(print(entries)) : store.append(print(added)));
    } catch (error) {
      stale = true;
      log(`could not write the health diary: ${messageOf(error)}`);
    }
  }

  return {
    async observe(lamps) {
      const at = new Date(now()).toISOString();
      await loaded;
      note(lamps, at);
      await saving;
    },
    async report() {
      await loaded;
      const lamps = seen ?? [...new Map(entries.map(({ lightId, name, reachable }) => [lightId, { id: lightId, name, reachable }])).values()];
      return {
        lights: lamps.map((lamp) => summarizeLamp(lamp, entries.filter((entry) => entry.lightId === lamp.id), now())),
        recent: entries.slice(-MOST_RECENT).reverse(),
      };
    },
  };
}

export function fileDiaryStore(path = healthDiaryPath()): DiaryStore {
  return {
    async read() {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
        throw error;
      }
    },
    append: (text) => appendPrivateFile(path, text),
    replace: (text) => writePrivateFile(path, text),
  };
}

/** Drops the oldest entries, but never the last one of a lamp, which says how the lamp is now. */
function prune(entries: Transition[]): Transition[] {
  let extra = entries.length - MOST_KEPT;
  if (extra <= 0) return entries;
  const last = new Map(entries.map((entry) => [entry.lightId, entry]));
  return entries.filter((entry) => {
    if (extra <= 0 || last.get(entry.lightId) === entry) return true;
    extra -= 1;
    return false;
  });
}

function print(entries: readonly Transition[]): string {
  return entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
}

function parseLine(line: string): Transition | null {
  try {
    return transitionSchema.safeParse(JSON.parse(line)).data ?? null;
  } catch {
    return null;
  }
}
