/**
 * Color math for the picker.
 *
 * Hue takes a CIE xy chromaticity. A picker drawn straight on xy is mostly white, so this one works in OKLCH, where
 * equal steps look equal. Chromaticity in OKLCH depends only on the hue and the ratio of chroma to lightness, so a
 * picked color is a hue plus a vividness: that ratio as a share of the largest one Gamut C can show at that hue.
 *
 * A bulb with another gamut gets the closest color it can show. Vividness still counts from Gamut C there, because the
 * edge of an older bulb is no use as a scale: Gamut B stops just short of white on its cyan side.
 */

import type { Gamut } from "./api";

export type Xy = { x: number; y: number };
export type Oklch = { l: number; c: number; h: number };
/** `hue` is an OKLCH hue in degrees. `vividness` runs from 0 (white) to 1 (the edge of Gamut C). */
export type PickedColor = { hue: number; vividness: number };
export type WhiteRange = { min: number; max: number };
export type WhiteStop = { name: string; kelvin: number; mirek: number };
/** What the picker sends: a color or a warmth, never both. */
export type ColorChoice = { xy: Xy } | { mirek: number };

type Triple = readonly [number, number, number];
type Matrix = readonly [Triple, Triple, Triple];

const D65: Xy = { x: 0.3127, y: 0.329 };

export const GAMUT_C = {
  red: { x: 0.6915, y: 0.3083 },
  green: { x: 0.17, y: 0.7 },
  blue: { x: 0.1532, y: 0.0475 },
} as const;

/** Curated colors for one tap: the strongest a lamp has, then softer ones for a room to sit in. */
export const COLOR_SWATCHES: readonly (PickedColor & { name: string })[] = [
  { name: "Red", hue: 28, vividness: 1 },
  { name: "Orange", hue: 52, vividness: 1 },
  { name: "Yellow", hue: 95, vividness: 1 },
  { name: "Green", hue: 152, vividness: 1 },
  { name: "Cyan", hue: 200, vividness: 1 },
  { name: "Blue", hue: 264, vividness: 1 },
  { name: "Violet", hue: 300, vividness: 1 },
  { name: "Magenta", hue: 340, vividness: 1 },
  { name: "Coral", hue: 32, vividness: 0.55 },
  { name: "Amber", hue: 65, vividness: 0.8 },
  { name: "Honey", hue: 85, vividness: 0.5 },
  { name: "Lime", hue: 120, vividness: 0.6 },
  { name: "Mint", hue: 160, vividness: 0.4 },
  { name: "Sky", hue: 230, vividness: 0.4 },
  { name: "Lavender", hue: 305, vividness: 0.4 },
  { name: "Rose", hue: 5, vividness: 0.5 },
];

const SRGB_TO_XYZ: Matrix = [
  [0.4123907993, 0.3575843394, 0.1804807884],
  [0.2126390059, 0.7151686788, 0.0721923154],
  [0.0193308187, 0.1191947798, 0.9505321522],
];
const XYZ_TO_SRGB: Matrix = [
  [3.2409699419, -1.5373831776, -0.4986107603],
  [-0.9692436363, 1.8759675015, 0.0415550574],
  [0.0556300797, -0.2039769589, 1.0569715142],
];
const SRGB_TO_LMS: Matrix = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LMS_TO_SRGB: Matrix = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const LMS_ROOT_TO_LAB: Matrix = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const LAB_TO_LMS_ROOT: Matrix = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];

/** Encoded sRGB channels from 0 to 1. Brightness is dropped, because the lamp dims separately. */
export function srgbToXy(r: number, g: number, b: number, gamut: Gamut | null = null): Xy {
  return clampToGamut(linearToXy([linearize(r), linearize(g), linearize(b)]), gamut);
}

export function oklchToXy(color: Oklch, gamut: Gamut | null = null): Xy {
  return clampToGamut(rawOklchToXy(color), gamut);
}

export function colorToXy(color: PickedColor, gamut: Gamut | null = null): Xy {
  const ratio = edgeRatio(color.hue) * clamp(color.vividness, 0, 1);
  return clampToGamut(rawOklchToXy({ l: 1, c: ratio, h: color.hue }), gamut);
}

export function xyToColor(xy: Xy): PickedColor {
  const inside = clampToGamut(xy);
  const linear = multiply(XYZ_TO_SRGB, [inside.x / inside.y, 1, (1 - inside.x - inside.y) / inside.y]);
  const [l, m, s] = multiply(SRGB_TO_LMS, linear);
  const [lightness, a, b] = multiply(LMS_ROOT_TO_LAB, [Math.cbrt(l), Math.cbrt(m), Math.cbrt(s)]);
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return { hue, vividness: clamp(Math.hypot(a, b) / lightness / edgeRatio(hue), 0, 1) };
}

/** A null gamut means Gamut C. */
export function insideGamut(xy: Xy, gamut: Gamut | null = null): boolean {
  const { red, green, blue } = usable(gamut);
  const turn = Math.sign(side(red, green, blue));
  return side(red, green, xy) * turn >= -1e-9 && side(green, blue, xy) * turn >= -1e-9 && side(blue, red, xy) * turn >= -1e-9;
}

/** The closest point the lamp can show, which is how the bridge treats an xy outside the triangle. */
export function clampToGamut(xy: Xy, gamut: Gamut | null = null): Xy {
  if (insideGamut(xy, gamut)) return { x: xy.x, y: xy.y };
  const { red, green, blue } = usable(gamut);
  let best: Xy = red;
  let bestDistance = Infinity;
  for (const [from, to] of [[red, green], [green, blue], [blue, red]] as const) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const along = clamp(((xy.x - from.x) * dx + (xy.y - from.y) * dy) / (dx * dx + dy * dy), 0, 1);
    const point = { x: from.x + along * dx, y: from.y + along * dy };
    const distance = Math.hypot(point.x - xy.x, point.y - xy.y);
    if (distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return { x: best.x, y: best.y };
}

export function sameGamut(a: Gamut | null, b: Gamut | null): boolean {
  if (a === null || b === null) return a === b;
  return (["red", "green", "blue"] as const).every((corner) => a[corner].x === b[corner].x && a[corner].y === b[corner].y);
}

/** Pale colors get the first third of the track. 60 to 100 percent gets the rest. */
export function vividnessForTrack(at: number): number {
  return Math.sqrt(clamp(at, 0, 1));
}

export function trackForVividness(vividness: number): number {
  return clamp(vividness, 0, 1) ** 2;
}

/** The API accepts 153 to 500 mirek, so a wider lamp is held to that. */
export function whiteRange(mirekMin: number | null, mirekMax: number | null): WhiteRange | null {
  if (mirekMin === null || mirekMax === null) return null;
  const min = Math.max(153, Math.ceil(mirekMin));
  const max = Math.min(500, Math.floor(mirekMax));
  return min < max ? { min, max } : null;
}

/** Mirek steps look even, so the track is linear in mirek. It is mirrored so that warm sits on the left. */
export function whiteTrack(value: number, range: WhiteRange): number {
  return range.min + range.max - clamp(value, range.min, range.max);
}

export function kelvinToMirek(kelvin: number, range: WhiteRange): number {
  return clamp(Math.round(1_000_000 / kelvin), range.min, range.max);
}

export function shownKelvin(mirek: number): number {
  return Math.round(10_000 / mirek) * 100;
}

const STOPS = [
  { name: "Candle", kelvin: 2200 },
  { name: "Warm", kelvin: 2700 },
  { name: "Neutral", kelvin: 4000 },
  { name: "Daylight", kelvin: 6500 },
] as const;

/** The quick stops this lamp can reach to within 5 percent. */
export function whiteStops(range: WhiteRange): WhiteStop[] {
  return STOPS.map((stop) => ({ ...stop, mirek: kelvinToMirek(stop.kelvin, range) })).filter(
    (stop) => Math.abs((stop.mirek * stop.kelvin) / 1_000_000 - 1) <= 0.05,
  );
}

/** Some bulbs report every corner as the same point. No color fits in that, so they are treated like Gamut C. */
function usable(gamut: Gamut | null): Gamut {
  return gamut === null || Math.abs(side(gamut.red, gamut.green, gamut.blue)) < 1e-6 ? GAMUT_C : gamut;
}

/** Above zero when `point` is left of the line from `from` to `to`. */
function side(from: Xy, to: Xy, point: Xy): number {
  return (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
}

/** The largest chroma-to-lightness ratio Gamut C can show at a hue. */
function edgeRatio(hue: number): number {
  const fits = (ratio: number): boolean => insideGamut(rawOklchToXy({ l: 1, c: ratio, h: hue }));
  let inside = 0;
  let outside = 0.02;
  while (fits(outside)) {
    inside = outside;
    outside += 0.02;
  }
  for (let step = 0; step < 24; step += 1) {
    const middle = (inside + outside) / 2;
    if (fits(middle)) inside = middle;
    else outside = middle;
  }
  return inside;
}

function rawOklchToXy({ l, c, h }: Oklch): Xy {
  const angle = (h * Math.PI) / 180;
  const [long, medium, short] = multiply(LAB_TO_LMS_ROOT, [l, c * Math.cos(angle), c * Math.sin(angle)]);
  return linearToXy(multiply(LMS_TO_SRGB, [long ** 3, medium ** 3, short ** 3]));
}

function linearToXy(linear: Triple): Xy {
  const [x, y, z] = multiply(SRGB_TO_XYZ, linear);
  const sum = x + y + z;
  return sum <= 0 ? { ...D65 } : { x: x / sum, y: y / sum };
}

function linearize(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function multiply(matrix: Matrix, [a, b, c]: Triple): Triple {
  const row = (line: Triple): number => line[0] * a + line[1] * b + line[2] * c;
  return [row(matrix[0]), row(matrix[1]), row(matrix[2])];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
