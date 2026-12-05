/** Comma-separated tags: trim, lowercase, drop empties, keep the first of each. */
export function parseTags(input: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of input.split(",")) {
    const tag = part.trim().toLowerCase();
    if (tag.length === 0 || seen.has(tag)) {
      continue;
    }
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

/** Form text for tags already stored on an entry. */
export function formatTags(tags: readonly string[] | undefined): string {
  return tags?.join(", ") ?? "";
}
