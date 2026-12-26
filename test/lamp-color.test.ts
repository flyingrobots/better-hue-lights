import { describe, expect, test } from "bun:test";
import { lampModeLabel, lampSliderColor, lampSwatch } from "../web/src/lib/lamp-color.ts";

const warm = {
  on: true,
  color: false,
  xy: null,
  mirek: 370,
};

const red = {
  on: true,
  color: true,
  xy: { x: 0.675, y: 0.322 },
  mirek: null,
};

describe("lamp color", () => {
  test("labels a temperature light with its kelvin readout", () => {
    expect(lampModeLabel(warm)).toBe("2703K");
  });

  test("labels a color-mode light as Color", () => {
    expect(lampModeLabel(red)).toBe("Color");
  });

  test("mutes an off lamp swatch to grey", () => {
    expect(lampSwatch({ ...red, on: false })).toBe("oklch(0.62 0.01 260)");
  });

  test("tints an on lamp slider with the live color", () => {
    expect(lampSliderColor(red)).toBe(lampSwatch(red));
    expect(lampSwatch(red)).not.toBe("oklch(0.62 0.01 260)");
  });
});
