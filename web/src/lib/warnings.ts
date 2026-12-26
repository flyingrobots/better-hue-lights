const deviceId = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function briefError(message: string): string | null {
  const text = message.trim();
  if (text.length === 0 || text.length > 80) return null;
  if (deviceId.test(text) || text.includes("communication issues")) return null;
  return text;
}

export function warningNotice(warnings: readonly string[]): string | null {
  const useful = warnings.filter((warning) => !warning.includes("communication issues"));
  if (useful.length > 0) return briefError(useful.join(" ")) ?? "The bridge stored the change with a warning.";
  if (warnings.some((warning) => warning.includes("communication issues"))) return "Some lights did not answer.";
  return null;
}
