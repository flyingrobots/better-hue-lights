export type StoredValue<T> = {
  read: () => T;
  save: (value: T) => void;
};

/** One choice kept in the browser. Without storage it still lasts until the page closes. */
export function storedValue<T>(key: string, parse: (text: string | null) => T, print: (value: T) => string): StoredValue<T> {
  let known: { value: T } | null = null;
  return {
    read() {
      known ??= { value: parse(readText(key)) };
      return known.value;
    },
    save(value) {
      known = { value };
      try {
        localStorage.setItem(key, print(value));
      } catch {
        // The value in memory is still used.
      }
    },
  };
}

function readText(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
