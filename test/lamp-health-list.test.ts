import { expect, test } from "bun:test";
import type { LampHealth } from "../src/lamp-health.ts";
import { lampsWithDrops, offlineText } from "../web/src/lib/lamp-health.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function lamp(name: string, change: Partial<LampHealth> = {}): LampHealth {
  return { lightId: `light-${name}`, name, currentReachable: true, lastChangedAt: null, drops7d: 0, totalOfflineMs7d: 0, tag: "healthy", ...change };
}

test("lists the lamps with a drop, and one that has been gone all week", () => {
  const listed = lampsWithDrops([lamp("steady"), lamp("dropped", { drops7d: 1, totalOfflineMs7d: MINUTE }), lamp("gone", { totalOfflineMs7d: 168 * HOUR, tag: "wall_switch" })]);
  expect(listed.map(({ name }) => name)).toEqual(["gone", "dropped"]);
});

test("puts flaky lamps first, then switched-off ones, and the most drops first in each", () => {
  const given = [
    lamp("unclear", { drops7d: 9 }),
    lamp("wall", { drops7d: 7, tag: "wall_switch" }),
    lamp("flaky-few", { drops7d: 3, tag: "flaky" }),
    lamp("flaky-many", { drops7d: 8, tag: "flaky" }),
  ];
  expect(lampsWithDrops(given).map(({ name }) => name)).toEqual(["flaky-many", "flaky-few", "wall", "unclear"]);
  expect(given[0]?.name).toBe("unclear");
});

test.each([
  [0, "less than a minute"],
  [59_999, "less than a minute"],
  [MINUTE, "1 min"],
  [59 * MINUTE + 59_999, "59 min"],
  [HOUR, "1 h"],
  [3 * HOUR + 20 * MINUTE, "3 h 20 min"],
  [24 * HOUR, "1 d"],
  [53 * HOUR + 59 * MINUTE, "2 d 5 h"],
])("%d ms without the lamp reads as %s", (ms, text) => {
  expect(offlineText(ms)).toBe(text);
});
