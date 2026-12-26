export type SceneSwatch = {
  x?: number;
  y?: number;
  mirek?: number;
};

export type LinearRgb = { r: number; g: number; b: number };

const MAX_COLORS = 8;

export function sceneColors(swatches: SceneSwatch[]): string[] {
  const colors: string[] = [];
  const seen = new Set<string>();
  for (const swatch of swatches) {
    const css = swatchCss(swatch);
    if (css === null || seen.has(css)) continue;
    seen.add(css);
    colors.push(css);
    if (colors.length === MAX_COLORS) break;
  }
  return colors;
}

export function swatchCss(swatch: SceneSwatch): string | null {
  if (swatch.x !== undefined && swatch.y !== undefined) return xyToCss(swatch.x, swatch.y);
  if (swatch.mirek !== undefined) return mirekToCss(swatch.mirek);
  return null;
}

export function xyToLinear(x: number, y: number): LinearRgb {
  if (y <= 0) return { r: 0, g: 0, b: 0 };
  const luminance = 1;
  const X = (luminance / y) * x;
  const Z = (luminance / y) * (1 - x - y);
  const r = Math.max(0, 1.656492 * X - 0.354851 * luminance - 0.255038 * Z);
  const g = Math.max(0, -0.707196 * X + 1.655397 * luminance + 0.036152 * Z);
  const b = Math.max(0, 0.051713 * X - 0.121364 * luminance + 1.01153 * Z);
  const peak = Math.max(r, g, b, 1e-6);
  return { r: r / peak, g: g / peak, b: b / peak };
}

/** The other way around, from a color of any brightness. Black has no hue, so it has no xy. */
export function linearToXy({ r, g, b }: LinearRgb): { x: number; y: number } | null {
  const X = 0.664511 * r + 0.154324 * g + 0.162028 * b;
  const Y = 0.283881 * r + 0.668433 * g + 0.047685 * b;
  const Z = 0.000088 * r + 0.07231 * g + 0.986039 * b;
  const sum = X + Y + Z;
  return sum <= 0 ? null : { x: X / sum, y: Y / sum };
}

export function xyToCss(x: number, y: number): string {
  const linear = xyToLinear(x, y);
  return rgbCss(gamma(linear.r), gamma(linear.g), gamma(linear.b));
}

export function mirekToCss(mirek: number): string {
  const kelvin = Math.min(12000, Math.max(1000, 1_000_000 / mirek));
  const temp = kelvin / 100;
  const r = temp <= 66 ? 255 : clampByte(329.698727446 * (temp - 60) ** -0.1332047592);
  const g =
    temp <= 66
      ? clampByte(99.4708025861 * Math.log(temp) - 161.1195681661)
      : clampByte(288.1221695283 * (temp - 60) ** -0.0755148492);
  const b = temp >= 66 ? 255 : temp <= 19 ? 0 : clampByte(138.5177312231 * Math.log(temp - 10) - 305.0447927307);
  return `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;
}

function gamma(channel: number): number {
  const value = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
  return Math.min(1, Math.max(0, value));
}

function rgbCss(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, value));
}
