/**
 * Turns free text into a safe FTS5 MATCH expression: every word must match as a prefix.
 * Anything that could be FTS syntax (quotes, operators, column filters) is stripped.
 * Returns null when nothing searchable is left.
 */
export function toFtsQuery(input: string): string | null {
  const words = input
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0)
    .slice(0, 8);
  if (words.length === 0) return null;
  return words.map((w) => `"${w}"*`).join(" ");
}
