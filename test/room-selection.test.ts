import { describe, expect, test } from "bun:test";
import { roomTabAfterSelect } from "../web/src/lib/room-selection.ts";

describe("room tab selection", () => {
  test("keeps the Lights tab when the same room is selected again", () => {
    expect(roomTabAfterSelect("dining", "dining", "lights")).toBe("lights");
  });

  test("opens Scenes when the selected room changes", () => {
    expect(roomTabAfterSelect("dining", "kitchen", "lights")).toBe("scenes");
  });

  test("opens Scenes on the first room selection", () => {
    expect(roomTabAfterSelect(null, "dining", "lights")).toBe("scenes");
  });
});
