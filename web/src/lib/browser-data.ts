type BrowserStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

const OLD_PREFIX = "hue-home-";
const PREFIX = "better-hue-lights-";

/** Moves pins, the theme, and other choices saved under the app's old name. Runs before the page reads any of them. */
export function adoptOldKeys(storage: BrowserStorage): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) {
    if (key === null || !key.startsWith(OLD_PREFIX)) continue;
    const value = storage.getItem(key);
    const next = PREFIX + key.slice(OLD_PREFIX.length);
    try {
      if (value !== null && storage.getItem(next) === null) storage.setItem(next, value);
      storage.removeItem(key);
    } catch {
      // The choice stays under its old name, and the next visit tries again.
    }
  }
}
