import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { z } from "zod";

export type JsonFile<T> = {
  /** Null when nothing has been stored yet. */
  read: () => Promise<T | null>;
  write: (value: T) => Promise<void>;
};

/** One checked JSON file that only this user can read. */
export function jsonFile<T>(path: string, schema: z.ZodType<T>): JsonFile<T> {
  return {
    async read() {
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      }
      try {
        return schema.parse(JSON.parse(text));
      } catch (error) {
        throw new Error(`${basename(path)} is damaged; fix or delete ${path}`, { cause: error });
      }
    },
    async write(value) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      // A rename replaces the file in one step, so a crash cannot leave half of it.
      const draft = `${path}.${process.pid}.tmp`;
      await writeFile(draft, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
      await rename(draft, path);
    },
  };
}
