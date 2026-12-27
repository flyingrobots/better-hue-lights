import { describe, expect, test } from "bun:test";
import { describePattern, dotStyle, findPattern, nudged, parsePatternChoice, patternId, pointAt, rgbBytes, secondsPerLamp } from "../web/src/lib/floorplan.ts";
import { EMBERS } from "./support/recipes.ts";

describe("floorplan canvas", () => {
  test("the front of the room is at the top, and left is left", () => {
    expect(dotStyle({ x: -1, y: 1 })).toEqual({ left: "0%", top: "0%" });
    expect(dotStyle({ x: 0.5, y: -1 })).toEqual({ left: "75%", top: "100%" });
  });

  test("a pointer lands on the place it is over, and never outside the room", () => {
    const box = { left: 100, top: 50, width: 400, height: 200 };
    expect(pointAt(300, 150, box)).toEqual({ x: 0, y: 0 });
    expect(pointAt(400, 100, box)).toEqual({ x: 0.5, y: 0.5 });
    expect(pointAt(9_000, -20, box)).toEqual({ x: 1, y: 1 });
  });

  test("arrow keys move a dot one step, and stop at the wall", () => {
    expect(nudged({ x: 0, y: 0 }, "ArrowUp")).toEqual({ x: 0, y: 0.05 });
    expect(nudged({ x: 0.98, y: 0 }, "ArrowRight")).toEqual({ x: 1, y: 0 });
    expect(nudged({ x: 0, y: 0 }, "Enter")).toBeNull();
  });
});

describe("pattern colors on the page", () => {
  // Oracle: the sRGB curve takes linear 0.2159 to 128 of 255.
  test("keep the hue of the mix, and show a dim lamp brighter than its share", () => {
    expect(rgbBytes({ r: 1, g: 0.2159, b: 0 })).toEqual([255, 128, 0]);
    expect(rgbBytes({ r: 0.4, g: 0.08636, b: 0 })).toEqual([147, 74, 0]);
    expect(rgbBytes({ r: 0, g: 0, b: 0 })).toEqual([0, 0, 0]);
  });

  test("lamps that take turns wait a tenth of a second for each other", () => {
    expect(secondsPerLamp(5)).toBe(0.5);
    expect(secondsPerLamp(23)).toBe(2.3);
  });
});

describe("remembered pattern", () => {
  const start = { stageId: null, shader: "wave" as const, speed: 1, intensity: 1 };

  test("comes back as it was stored", () => {
    const choice = { stageId: "room-a", shader: "storm" as const, speed: 1.5, intensity: 0.4 };
    expect(parsePatternChoice(JSON.stringify(choice))).toEqual(choice);
  });

  test.each([
    ["nothing", null],
    ["not JSON", "{"],
    ["a list", "[1]"],
    ["a pattern that is no name and values out of range", JSON.stringify({ stageId: 4, shader: 7, speed: 9, intensity: 0 })],
  ])("starts from the defaults with %s", (_name, raw) => {
    expect(parsePatternChoice(raw)).toEqual(start);
  });
});

describe("the pattern a choice stands for", () => {
  const edited = { ...EMBERS, detail: "Dimmer." };

  test("is a built-in shader, a saved recipe, or the recipe that runs", () => {
    expect(findPattern("plasma", [EMBERS], null)).toBe("plasma");
    expect(findPattern(EMBERS.id, [EMBERS], "wave")).toEqual(EMBERS);
    // Somebody started it from a preview and did not save it.
    expect(findPattern(EMBERS.id, [], EMBERS)).toEqual(EMBERS);
    expect(findPattern(EMBERS.id, [edited], EMBERS)).toEqual(edited);
  });

  test("is the first shader when the recipe is gone", () => {
    expect(findPattern(EMBERS.id, [], null)).toBe("wave");
    expect(findPattern("strobe", [EMBERS], "plasma")).toBe("wave");
  });

  test("has an id, a name, and a few words about it", () => {
    expect([patternId("storm"), patternId(EMBERS)]).toEqual(["storm", "embers-1"]);
    expect(describePattern("aurora_spatial")).toEqual({ name: "Aurora", detail: "Green and violet bands that drift" });
    expect(describePattern(EMBERS)).toEqual({ name: "Slow embers", detail: "Warm spots that drift toward the window." });
    const { detail: _detail, ...plain } = EMBERS;
    expect(describePattern({ ...plain, layers: [...EMBERS.layers, { kind: "breathe", color: { r: 1, g: 0, b: 0 }, periodSec: 8, weight: 0.2 }] }).detail).toBe("Embers and breathe");
  });
});
