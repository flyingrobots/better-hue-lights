export function sceneSwatch(colors: string[]): string {
  const first = colors[0];
  if (first === undefined || first.length === 0) return "var(--muted)";
  return first;
}
