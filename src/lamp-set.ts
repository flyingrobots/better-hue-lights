/** Some lamps by id, or every lamp there is. */
export type Lamps = readonly string[] | "all";

export function overlap(some: Lamps, others: Lamps): boolean {
  if (some === "all") return others.length > 0;
  return others === "all" ? some.length > 0 : some.some((id) => others.includes(id));
}
