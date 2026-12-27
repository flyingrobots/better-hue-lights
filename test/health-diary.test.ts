import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHealthDiary, fileDiaryStore, MOST_KEPT, type DiaryStore } from "../src/health-diary.ts";
import { summarizeLamp, type Transition } from "../src/lamp-health.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-20T12:00:00.000Z");

const lamp = (id: string, reachable: boolean | null) => ({ id, name: `The ${id}`, reachable });
const entry = (id: string, reachable: boolean, at: number): Transition => ({ at: new Date(at).toISOString(), lightId: id, name: `The ${id}`, reachable });
const lines = (entries: readonly Transition[]): string => entries.map((one) => `${JSON.stringify(one)}\n`).join("");
const read = (text: string): unknown[] => text.split("\n").filter(Boolean).map((line): unknown => JSON.parse(line));

/** A diary on a file in memory, which can be told to fail. */
function createRig(stored = "") {
  const file = { text: stored, appends: 0, replaces: 0, readable: true, writable: true };
  const clock = { now: NOW };
  const told: string[] = [];
  const guard = (allowed: boolean): void => {
    if (!allowed) throw new Error("disk trouble");
  };
  const store: DiaryStore = {
    read: async () => (guard(file.readable), file.text),
    append: async (text) => {
      guard(file.writable);
      file.appends += 1;
      file.text += text;
    },
    replace: async (text) => {
      guard(file.writable);
      file.replaces += 1;
      file.text = text;
    },
  };
  const open = () => createHealthDiary({ store, now: () => clock.now, log: (message) => void told.push(message) });
  return { file, clock, told, open, diary: open() };
}

describe("the diary", () => {
  test("writes one line when a lamp drops off and one when it is back, and nothing in between", async () => {
    const { diary, file, clock } = createRig();
    await diary.observe([lamp("a", true), lamp("b", true)]);
    expect(file.text).toBe("");
    clock.now += MINUTE;
    await diary.observe([lamp("a", false), lamp("b", true)]);
    await diary.observe([lamp("a", false), lamp("b", true)]);
    clock.now += MINUTE;
    await diary.observe([lamp("a", true), lamp("b", true)]);
    expect(read(file.text)).toEqual([entry("a", false, NOW + MINUTE), entry("a", true, NOW + 2 * MINUTE)]);
    expect(file.replaces).toBe(0);
  });

  test("notes what changed while the server was down, and nothing that did not", async () => {
    const rig = createRig(lines([entry("a", false, NOW - DAY), entry("b", false, NOW - DAY)]));
    await rig.diary.observe([lamp("a", true), lamp("b", false), lamp("c", false), lamp("d", true)]);
    expect(read(rig.file.text).slice(2)).toEqual([entry("a", true, NOW), entry("c", false, NOW)]);
  });

  test("leaves out a lamp whose connection the bridge does not report", async () => {
    const { diary, file } = createRig();
    await diary.observe([lamp("a", null)]);
    expect(file.text).toBe("");
    expect((await diary.report()).lights).toMatchObject([{ lightId: "a", currentReachable: null, tag: "healthy" }]);
  });

  test("keeps changes in order that come faster than the disk", async () => {
    const { diary, file } = createRig();
    await Promise.all([false, true, false, true].map((reachable) => diary.observe([lamp("a", reachable)])));
    expect(read(file.text)).toMatchObject([{ reachable: false }, { reachable: true }, { reachable: false }, { reachable: true }]);
  });

  test("keeps the last 2,000 changes", async () => {
    const old = Array.from({ length: 2_000 }, (_, index) => entry("a", index % 2 === 1, NOW - DAY + index));
    const { diary, file } = createRig(lines(old));
    await diary.observe([lamp("a", false)]);
    expect(MOST_KEPT).toBe(2_000);
    expect(read(file.text)).toEqual([...old.slice(1), entry("a", false, NOW)]);
  });

  // Otherwise a lamp that has been off for a month would count as a new drop after the next start.
  test("never forgets the last change of a lamp, however old it is", async () => {
    const old = [entry("quiet", true, NOW - 41 * DAY), entry("quiet", false, NOW - 40 * DAY), ...Array.from({ length: 1_998 }, (_, index) => entry("a", index % 2 === 1, NOW - DAY + index))];
    const rig = createRig(lines(old));
    await rig.diary.observe([lamp("a", false), lamp("quiet", false)]);
    await rig.diary.observe([lamp("a", true), lamp("quiet", false)]);
    const kept = read(rig.file.text);
    expect(kept).toHaveLength(2_000);
    expect(kept.slice(0, 2)).toEqual([old[1], old[3]]);
    expect(kept.at(-1)).toEqual(entry("a", true, NOW));
  });

  test.each([
    ["a line that a crash cut short", '{"at":"2026-12-2'],
    ["a damaged line between others", '{"at":"2026-12-2\n'],
  ])("passes over %s, and mends the file with the next change", async (_name, damage) => {
    const good = entry("a", false, NOW - HOUR);
    const { diary, file, told } = createRig(`${lines([good])}${damage}`);
    expect((await diary.report()).recent).toEqual([good]);
    await diary.observe([lamp("a", true)]);
    expect(read(file.text)).toEqual([good, entry("a", true, NOW)]);
    expect(told).toEqual(["the health diary has 1 line that cannot be read"]);
  });

  test("starts a new line when only the end of the last one was lost", async () => {
    const good = entry("a", false, NOW - HOUR);
    const { diary, file } = createRig(lines([good]).trimEnd());
    await diary.observe([lamp("a", true)]);
    expect(read(file.text)).toEqual([good, entry("a", true, NOW)]);
  });

  test("keeps going when the disk is full, and catches up later", async () => {
    const { diary, file, told } = createRig();
    file.writable = false;
    await diary.observe([lamp("a", false)]);
    expect((await diary.report()).recent).toHaveLength(1);
    expect(told).toEqual(["could not write the health diary: disk trouble"]);
    file.writable = true;
    await diary.observe([lamp("a", true)]);
    expect(read(file.text)).toMatchObject([{ reachable: false }, { reachable: true }]);
  });

  test("does not write over a file it could not read", async () => {
    const rig = createRig();
    rig.file.text = "precious";
    rig.file.readable = false;
    const diary = rig.open();
    await diary.observe([lamp("a", false)]);
    expect([rig.file.text, (await diary.report()).recent.length]).toEqual(["precious", 1]);
    expect(rig.told).toEqual(["could not read the health diary, so changes are kept in memory only: disk trouble"]);
  });

  test("is a private file, in a folder that is made for it", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "hue-diary-")), "new", "health-diary.jsonl");
    const diary = createHealthDiary({ store: fileDiaryStore(path), now: () => NOW, log: () => undefined });
    await diary.observe([lamp("a", false)]);
    await diary.observe([lamp("a", true)]);
    expect(read(await readFile(path, "utf8"))).toEqual([entry("a", false, NOW), entry("a", true, NOW)]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    await writeFile(path, "cut");
    const next = createHealthDiary({ store: fileDiaryStore(path), now: () => NOW, log: () => undefined });
    await next.observe([lamp("a", false)]);
    expect(read(await readFile(path, "utf8"))).toEqual([entry("a", false, NOW)]);
  });
});

describe("the report", () => {
  test("has every lamp of the house, and the 50 newest changes, newest first", async () => {
    const old = Array.from({ length: 60 }, (_, index) => entry("a", index % 2 === 1, NOW - HOUR + index));
    const { diary } = createRig(lines([entry("gone", false, NOW - DAY), ...old]));
    await diary.observe([lamp("a", true), lamp("b", true)]);
    const { lights, recent } = await diary.report();
    expect(lights.map(({ lightId }) => lightId)).toEqual(["a", "b"]);
    expect(recent).toEqual(old.slice(10).reverse());
  });

  test("has the lamps of the diary while the bridge has not answered yet", async () => {
    const { diary } = createRig(lines([entry("a", false, NOW - HOUR)]));
    expect((await diary.report()).lights).toMatchObject([{ lightId: "a", name: "The a", currentReachable: false, totalOfflineMs7d: HOUR }]);
  });
});

/** A lamp that was gone at each `[hours ago, for how many hours]`. */
function gone(...blocks: Array<[ago: number, hours: number]>): Transition[] {
  return blocks.flatMap(([ago, hours]) => {
    const from = NOW - ago * HOUR;
    return [entry("a", false, from), ...(hours < ago ? [entry("a", true, from + hours * HOUR)] : [])];
  });
}
const repeat = (count: number, every: number, hours: number): Array<[number, number]> => Array.from({ length: count }, (_, index) => [(count - index) * every, hours]);
const health = (entries: Transition[]) => summarizeLamp(lamp("a", entries.at(-1)?.reachable ?? true), entries, NOW);

describe("the last seven days of a lamp", () => {
  test.each<[string, Transition[], string]>([
    ["never dropped off", [], "healthy"],
    ["is switched off every night", gone(...repeat(6, 24, 10)), "wall_switch"],
    ["was switched off once, for exactly two hours", gone([30, 2]), "wall_switch"],
    ["is off right now, and has been for three hours", gone([3, 3]), "wall_switch"],
    ["has been off for a month", gone([30 * 24, 30 * 24]), "wall_switch"],
    ["drops off for five minutes, three times", gone(...repeat(3, 1, 1 / 12)), "flaky"],
    ["drops off for an hour, again and again", gone(...repeat(12, 6, 1)), "flaky"],
    ["is switched off every night, and flaps far more often", gone(...repeat(3, 48, 10), ...repeat(10, 1, 0.1)), "flaky"],
    ["is switched off every night, with a few short drops", gone(...repeat(6, 24, 10), ...repeat(3, 1, 0.1)), "wall_switch"],
    ["dropped off briefly, twice", gone([5, 0.1], [3, 0.1]), "healthy"],
    ["dropped off a minute ago", gone([1 / 60, 1]), "healthy"],
    ["dropped off briefly, twice, and again a minute ago", gone([5, 0.1], [3, 0.1], [1 / 60, 1]), "healthy"],
    ["was flaky two weeks ago", gone(...repeat(10, 1, 0.1).map(([ago, hours]): [number, number] => [ago + 14 * 24, hours])), "healthy"],
  ])("that %s", (_name, entries, tag) => {
    expect(health(entries).tag).toBe(tag as "healthy");
  });

  test("counts the drops and adds up the time without the lamp", () => {
    expect(health(gone([50, 3], [20, 0.5], [1, 1]))).toEqual({
      lightId: "a",
      name: "The a",
      currentReachable: false,
      lastChangedAt: new Date(NOW - HOUR).toISOString(),
      drops7d: 3,
      totalOfflineMs7d: 4.5 * HOUR,
      tag: "wall_switch",
    });
  });

  test("counts only the part of a drop that is in the seven days, and not the drop itself", () => {
    expect(health(gone([8 * 24, 48]))).toMatchObject({ drops7d: 0, totalOfflineMs7d: DAY, tag: "wall_switch" });
  });

  test("counts a drop once when the diary has it twice", () => {
    const twice = [entry("a", false, NOW - 5 * HOUR), entry("a", false, NOW - 4 * HOUR), entry("a", true, NOW - 2 * HOUR), entry("a", true, NOW - HOUR)];
    expect(health(twice)).toMatchObject({ drops7d: 1, totalOfflineMs7d: 3 * HOUR });
  });

  test("never changed", () => {
    expect(health([])).toEqual({ lightId: "a", name: "The a", currentReachable: true, lastChangedAt: null, drops7d: 0, totalOfflineMs7d: 0, tag: "healthy" });
  });
});
