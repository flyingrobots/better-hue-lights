import { z } from "zod";

const clipResultSchema = z.object({
  errors: z.array(z.unknown()).default([]),
  data: z.array(z.unknown()).default([]),
});

export function clipWarnings(body: string): string[] {
  const parsed: unknown = JSON.parse(body);
  const result = clipResultSchema.parse(parsed);
  return result.errors.map(warningText);
}

function warningText(error: unknown): string {
  if (typeof error === "string" && error.length > 0) return error;
  if (typeof error === "object" && error !== null && "description" in error) {
    const description = error.description;
    if (typeof description === "string" && description.length > 0) return description;
  }
  return "bridge reported a write warning";
}
