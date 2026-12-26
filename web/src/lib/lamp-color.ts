export type LampColorSource = {
  on: boolean;
  color: boolean;
  xy: { x: number; y: number } | null;
  mirek: number | null;
};

const OFF_SWATCH = "oklch(0.62 0.01 260)";
const AMBER = "var(--accent)";

export function lampModeLabel(light: LampColorSource): string {
  if (light.mirek !== null && light.mirek > 0) return `${Math.round(1_000_000 / light.mirek)}K`;
  if (light.color && light.xy !== null) return "Color";
  return "";
}

export function lampRgb(light: LampColorSource): string | null {
  if (light.mirek !== null && light.mirek > 0) return mirekToCss(light.mirek);
  if (light.xy !== null) return xyToCss(light.xy.x, light.xy.y);
  return null;
}

export function lampSwatch(light: LampColorSource): string {
  if (!light.on) return OFF_SWATCH;
  return lampRgb(light) ?? AMBER;
}

export function lampSliderColor(light: LampColorSource): string {
  const rgb = lampRgb(light);
  if (rgb === null || isNeutral(rgb)) return AMBER;
  return rgb;
}

function isNeutral(css: string): boolean {
  const match = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(css);
  if (match === null) return true;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  return Math.max(r, g, b) - Math.min(r, g, b) < 28;
}

export function xyToCss(x: number, y: number): string {
  if (y <= 0) return "rgb(0 0 0)";
  const luminance = 1;
  const X = (luminance / y) * x;
  const Z = (luminance / y) * (1 - x - y);
  const r = Math.max(0, 1.656492 * X - 0.354851 * luminance - 0.255038 * Z);
  const g = Math.max(0, -0.707196 * X + 1.655397 * luminance + 0.036152 * Z);
  const b = Math.max(0, 0.051713 * X - 0.121364 * luminance + 1.01153 * Z);
  const peak = Math.max(r, g, b, 1e-6);
  return `rgb(${byte(gamma(r / peak))} ${byte(gamma(g / peak))} ${byte(gamma(b / peak))})`;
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

function byte(channel: number): number {
  return Math.round(channel * 255);
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}
