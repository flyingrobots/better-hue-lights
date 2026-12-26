import { describe, expect, test } from "bun:test";
import {
  clampToGamut,
  COLOR_SWATCHES,
  colorToXy,
  GAMUT_C,
  insideGamut,
  kelvinToMirek,
  oklchToXy,
  shownKelvin,
  srgbToXy,
  trackForVividness,
  vividnessForTrack,
  whiteRange,
  whiteStops,
  whiteTrack,
  xyToColor,
} from "../web/src/lib/color-picker.ts";

const D65 = { x: 0.3127, y: 0.329 };

function near(actual: { x: number; y: number }, expected: { x: number; y: number }, digits = 3): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
}

describe("sRGB to Hue xy", () => {
  // Oracle: the sRGB primaries and white point in IEC 61966-2-1.
  test("red lands on the sRGB red primary", () => near(srgbToXy(1, 0, 0), { x: 0.64, y: 0.33 }));
  test("green lands on the sRGB green primary", () => near(srgbToXy(0, 1, 0), { x: 0.3, y: 0.6 }));
  test("white lands on D65", () => near(srgbToXy(1, 1, 1), D65));
  test("grey has the same chromaticity as white", () => near(srgbToXy(0.4, 0.4, 0.4), D65));

  test("black falls back to white rather than dividing by zero", () => near(srgbToXy(0, 0, 0), D65));

  // sRGB blue is (0.15, 0.06), just outside the blue edge of Gamut C.
  test("blue is pulled onto the edge of Gamut C", () => {
    const blue = srgbToXy(0, 0, 1);
    expect(insideGamut(blue)).toBe(true);
    expect(Math.hypot(blue.x - 0.15, blue.y - 0.06)).toBeLessThan(0.005);
  });
});

describe("OKLCH to Hue xy", () => {
  // Oracle: the OKLCH values CSS Color 4 gives for the sRGB primaries.
  test("the OKLCH of sRGB red matches the sRGB red primary", () => {
    near(oklchToXy({ l: 0.62796, c: 0.25768, h: 29.2339 }), { x: 0.64, y: 0.33 });
  });

  test("the OKLCH of sRGB green matches the sRGB green primary", () => {
    near(oklchToXy({ l: 0.86644, c: 0.29483, h: 142.4953 }), { x: 0.3, y: 0.6 });
  });

  test("zero chroma is D65 at any lightness", () => {
    near(oklchToXy({ l: 0.3, c: 0, h: 200 }), D65);
    near(oklchToXy({ l: 0.9, c: 0, h: 20 }), D65);
  });

  test("a chroma no lamp can show stays inside Gamut C", () => {
    for (let h = 0; h < 360; h += 15) expect(insideGamut(oklchToXy({ l: 0.6, c: 0.5, h }))).toBe(true);
  });
});

describe("Gamut C clamp", () => {
  test("leaves a point inside the triangle alone", () => {
    expect(clampToGamut({ x: 0.4, y: 0.4 })).toEqual({ x: 0.4, y: 0.4 });
  });

  test("moves a point past a corner to that corner", () => {
    near(clampToGamut({ x: 0.8, y: 0.29 }), GAMUT_C.red, 6);
    near(clampToGamut({ x: 0.1, y: 0.9 }), GAMUT_C.green, 6);
    near(clampToGamut({ x: 0.1, y: 0 }), GAMUT_C.blue, 6);
  });

  test("moves a point past an edge to the closest point on that edge", () => {
    const outside = { x: 0.1, y: 0.35 };
    const clamped = clampToGamut(outside);
    const { green, blue } = GAMUT_C;
    const edge = { x: green.x - blue.x, y: green.y - blue.y };
    expect((clamped.x - outside.x) * edge.x + (clamped.y - outside.y) * edge.y).toBeCloseTo(0, 9);
    expect(insideGamut(clamped)).toBe(true);
  });
});

describe("a bulb's own gamut", () => {
  // Oracle: the Gamut A and B corners Philips publishes for its older bulbs.
  const gamutA = { red: { x: 0.704, y: 0.296 }, green: { x: 0.2151, y: 0.7106 }, blue: { x: 0.138, y: 0.08 } };
  const gamutB = { red: { x: 0.675, y: 0.322 }, green: { x: 0.409, y: 0.518 }, blue: { x: 0.167, y: 0.04 } };

  test("moves a point Gamut C can show, and this bulb cannot, to the closest point the bulb can", () => {
    const green = GAMUT_C.green;
    expect(insideGamut(green)).toBe(true);
    expect(insideGamut(green, gamutB)).toBe(false);
    near(clampToGamut(green, gamutB), gamutB.green, 6);
  });

  test("no sampled point of the triangle is closer than the one chosen", () => {
    let checked = 0;
    for (let hue = 0; hue < 360; hue += 10) {
      const target = colorToXy({ hue, vividness: 1 });
      const chosen = clampToGamut(target, gamutB);
      const distance = Math.hypot(chosen.x - target.x, chosen.y - target.y);
      for (let r = 0; r <= 40; r += 1) {
        for (let g = 0; g <= 40 - r; g += 1) {
          const [a, b, c] = [r / 40, g / 40, (40 - r - g) / 40] as const;
          const x = a * gamutB.red.x + b * gamutB.green.x + c * gamutB.blue.x;
          const y = a * gamutB.red.y + b * gamutB.green.y + c * gamutB.blue.y;
          expect(Math.hypot(x - target.x, y - target.y)).toBeGreaterThanOrEqual(distance - 1e-9);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(36 * 861);
  });

  test("every way to make an xy stays inside the bulb's triangle", () => {
    for (const gamut of [gamutA, gamutB, GAMUT_C]) {
      for (let hue = 0; hue < 360; hue += 15) {
        for (const vividness of [0, 0.5, 1]) expect(insideGamut(colorToXy({ hue, vividness }, gamut), gamut)).toBe(true);
        expect(insideGamut(oklchToXy({ l: 0.6, c: 0.4, h: hue }, gamut), gamut)).toBe(true);
      }
      for (const [r, g, b] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]] as const) expect(insideGamut(srgbToXy(r, g, b, gamut), gamut)).toBe(true);
    }
  });

  test("a color the bulb can show is the same as on any other bulb", () => {
    near(colorToXy({ hue: 40, vividness: 0.5 }, gamutB), colorToXy({ hue: 40, vividness: 0.5 }), 9);
  });

  test("a bulb without a gamut is held to Gamut C", () => {
    expect(clampToGamut({ x: 0.8, y: 0.29 }, null)).toEqual(clampToGamut({ x: 0.8, y: 0.29 }, GAMUT_C));
    expect(colorToXy({ hue: 140, vividness: 1 }, null)).toEqual(colorToXy({ hue: 140, vividness: 1 }, GAMUT_C));
  });

  test("a triangle with no area counts as no gamut", () => {
    const point = { x: 0, y: 0 };
    near(clampToGamut({ x: 0.8, y: 0.29 }, { red: point, green: point, blue: point }), GAMUT_C.red, 6);
  });

  test("the corners may come in either order", () => {
    const flipped = { red: gamutB.blue, green: gamutB.green, blue: gamutB.red };
    expect(clampToGamut({ x: 0.45, y: 0.4 }, flipped)).toEqual({ x: 0.45, y: 0.4 });
  });
});

describe("color swatches", () => {
  test("have their own names and look different from each other", () => {
    expect(COLOR_SWATCHES.length).toBeGreaterThan(8);
    expect(new Set(COLOR_SWATCHES.map((swatch) => swatch.name)).size).toBe(COLOR_SWATCHES.length);
    const points = COLOR_SWATCHES.map((swatch) => colorToXy(swatch));
    for (const [i, a] of points.entries()) {
      for (const b of points.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.02);
    }
  });
});

describe("picked color", () => {
  test("no vividness is white at every hue", () => {
    for (let hue = 0; hue < 360; hue += 30) near(colorToXy({ hue, vividness: 0 }), D65);
  });

  test("full vividness sits on the edge of Gamut C at every hue", () => {
    for (let hue = 0; hue < 360; hue += 3) {
      const xy = colorToXy({ hue, vividness: 1 });
      expect(insideGamut(xy)).toBe(true);
      const past = { x: D65.x + (xy.x - D65.x) * 1.02, y: D65.y + (xy.y - D65.y) * 1.02 };
      expect(insideGamut(past)).toBe(false);
    }
  });

  test("full vividness reaches past what sRGB can show", () => {
    const red = colorToXy({ hue: 29, vividness: 1 });
    expect(red.x).toBeGreaterThan(0.66);
  });

  test("a color read back from xy keeps its hue and vividness", () => {
    let checked = 0;
    for (let hue = 0; hue < 360; hue += 7) {
      for (const vividness of [0.1, 0.35, 0.6, 0.85, 1]) {
        const back = xyToColor(colorToXy({ hue, vividness }));
        const turn = Math.abs(((back.hue - hue + 540) % 360) - 180);
        expect(turn).toBeLessThan(0.5);
        expect(back.vividness).toBeCloseTo(vividness, 2);
        checked += 1;
      }
    }
    expect(checked).toBe(260);
  });

  test("an xy outside Gamut C reads as fully vivid", () => {
    expect(xyToColor({ x: 0.735, y: 0.265 }).vividness).toBeCloseTo(1, 2);
  });
});

describe("vividness track", () => {
  test("60 to 100 percent takes most of the track", () => {
    expect(1 - trackForVividness(0.6)).toBeGreaterThan(0.6);
  });

  test("keeps both ends", () => {
    expect(vividnessForTrack(0)).toBe(0);
    expect(vividnessForTrack(1)).toBe(1);
  });

  test("a track position survives the round trip", () => {
    for (let at = 0; at <= 1; at += 0.05) expect(trackForVividness(vividnessForTrack(at))).toBeCloseTo(at, 9);
  });
});

describe("white track", () => {
  const range = { min: 153, max: 500 };

  test("runs from the warmest mirek to the coolest", () => {
    expect(whiteTrack(500, range)).toBe(153);
    expect(whiteTrack(153, range)).toBe(500);
  });

  test("turns a kelvin into the nearest mirek the lamp accepts", () => {
    expect(kelvinToMirek(2700, range)).toBe(370);
    expect(kelvinToMirek(6500, range)).toBe(154);
    expect(kelvinToMirek(1000, range)).toBe(500);
    expect(kelvinToMirek(2000, { min: 153, max: 454 })).toBe(454);
  });

  test("reads the quick stops back as the kelvin on their labels", () => {
    expect(whiteStops(range).map((stop) => [stop.name, shownKelvin(stop.mirek)])).toEqual([
      ["Candle", 2200],
      ["Warm", 2700],
      ["Neutral", 4000],
      ["Daylight", 6500],
    ]);
  });

  test("leaves out a stop the lamp cannot come close to", () => {
    expect(whiteStops({ min: 250, max: 454 }).map((stop) => stop.name)).toEqual(["Candle", "Warm", "Neutral"]);
  });

  test("a lamp without a warmth range has no white track", () => {
    expect(whiteRange(null, null)).toBeNull();
    expect(whiteRange(300, 300)).toBeNull();
  });

  // The API accepts 153 to 500 mirek.
  test("a wider lamp is held to the range the API accepts", () => {
    expect(whiteRange(50, 1000)).toEqual({ min: 153, max: 500 });
  });
});
