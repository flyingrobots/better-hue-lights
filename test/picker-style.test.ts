import { describe, expect, test } from "bun:test";
import { parsePickerStyle } from "../web/src/lib/picker-style.ts";

describe("saved picker style", () => {
  test("keeps each style the picker has", () => {
    expect(["sliders", "pad", "swatches"].map(parsePickerStyle)).toEqual(["sliders", "pad", "swatches"]);
  });

  test("falls back to sliders for anything else", () => {
    expect([null, "", "wheel", "Pad"].map(parsePickerStyle)).toEqual(["sliders", "sliders", "sliders", "sliders"]);
  });
});
