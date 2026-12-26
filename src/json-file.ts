import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { z } from "zod";
import { writePrivateFile } from "./private-file.ts";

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
    write: (value) => writePrivateFile(path, `${JSON.stringify(value, null, 2)}\n`),
  };
}
