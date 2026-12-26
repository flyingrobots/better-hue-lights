import type { Gamut } from "./api";
import { colorToXy, sameGamut, vividnessForTrack } from "./color-picker";
import { xyToCss } from "./lamp-color";

const COLUMNS = 72;
const ROWS = 18;
const painted: { gamut: Gamut | null; image: string }[] = [];

/** The 2D pad as a CSS image, hue across and vividness up. Lamps with the same gamut share one, because painting it is slow. */
export function padImage(gamut: Gamut | null): string {
  const known = painted.find((entry) => sameGamut(entry.gamut, gamut));
  if (known !== undefined) return known.image;
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS;
  canvas.height = ROWS;
  const context = canvas.getContext("2d");
  if (context === null) return "none";
  for (let column = 0; column < COLUMNS; column += 1) {
    for (let row = 0; row < ROWS; row += 1) {
      const xy = colorToXy({ hue: (column / (COLUMNS - 1)) * 360, vividness: vividnessForTrack(1 - row / (ROWS - 1)) }, gamut);
      context.fillStyle = xyToCss(xy.x, xy.y);
      context.fillRect(column, row, 1, 1);
    }
  }
  const image = `url("${canvas.toDataURL()}")`;
  painted.push({ gamut, image });
  return image;
}
