import { describe, expect, test } from "bun:test";
import { adoptOldKeys } from "../web/src/lib/browser-data.ts";

describe("choices saved under the app's old name", () => {
  test("move to the new name with their values", () => {
    const storage = memoryStorage({ "hue-home-pinned-scenes": '{"kitchen":["relax"]}', "hue-home-theme": "dark" });
    adoptOldKeys(storage);
    expect(storage.entries()).toEqual({ "better-hue-lights-pinned-scenes": '{"kitchen":["relax"]}', "better-hue-lights-theme": "dark" });
  });

  test("never replace a newer choice", () => {
    const storage = memoryStorage({ "hue-home-theme": "dark", "better-hue-lights-theme": "light" });
    adoptOldKeys(storage);
    expect(storage.getItem("better-hue-lights-theme")).toBe("light");
  });

  test("leave another app's data on the same address alone", () => {
    const storage = memoryStorage({ theme: "blue", "my-hue-home-theme": "red" });
    adoptOldKeys(storage);
    expect(storage.entries()).toEqual({ theme: "blue", "my-hue-home-theme": "red" });
  });

  test("stay under the old name when the browser cannot store the new one", () => {
    const storage = memoryStorage({ "hue-home-theme": "dark" });
    storage.setItem = () => {
      throw new Error("quota");
    };
    adoptOldKeys(storage);
    expect(storage.entries()).toEqual({ "hue-home-theme": "dark" });
  });
});

function memoryStorage(initial: Record<string, string>) {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    entries: () => Object.fromEntries(values),
  };
}
