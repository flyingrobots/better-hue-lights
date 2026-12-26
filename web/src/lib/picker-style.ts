/** The three ways to pick a color. */
export const PICKER_STYLES = [
  { id: "sliders", label: "Sliders" },
  { id: "pad", label: "2D Pad" },
  { id: "swatches", label: "Swatches" },
] as const;

export type PickerStyle = (typeof PICKER_STYLES)[number]["id"];

export function parsePickerStyle(raw: string | null): PickerStyle {
  return PICKER_STYLES.find((style) => style.id === raw)?.id ?? "sliders";
}
