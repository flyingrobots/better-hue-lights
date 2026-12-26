export type ThemeChoice = "light" | "dark" | "system";

const storageKey = "better-hue-lights-theme";

export function readTheme(): ThemeChoice {
  const stored = localStorage.getItem(storageKey);
  if (stored === "light" || stored === "dark" || stored === "system") return stored;
  return "system";
}

export function applyTheme(choice: ThemeChoice): void {
  localStorage.setItem(storageKey, choice);
  const root = document.documentElement;
  root.dataset.theme = choice;
  root.style.colorScheme = choice === "system" ? "light dark" : choice;
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.classList.toggle("dark", dark);
}

export function watchSystemTheme(choice: () => ThemeChoice): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    if (choice() === "system") applyTheme("system");
  };
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
