const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

export function joinNames(names: readonly string[]): string {
  return conjunction.format(names);
}
