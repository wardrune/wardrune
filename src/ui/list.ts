import { siteLabel } from "../sites.js";
import type { EntryType, VaultEntry } from "../types.js";

export const TYPE_LABEL: Record<EntryType, string> = {
  password: "pass",
  apiKey: "api",
  note: "note",
  bookmark: "link",
};

/** Order the home list's `t` key steps through; null shows every type. */
const TYPE_CYCLE: (EntryType | null)[] = [null, "password", "apiKey", "note", "bookmark"];

export function nextType(type: EntryType | null): EntryType | null {
  return TYPE_CYCLE[(TYPE_CYCLE.indexOf(type) + 1) % TYPE_CYCLE.length] ?? null;
}

/** Frame chrome lines: header, rule, gap, filter, actions, rule, footer. */
export const LIST_CHROME_ROWS = 7;

/** Visible list rows from terminal height; chrome leaves limited room. */
export function windowSize(rows: number | undefined): number {
  if (rows == null || !Number.isFinite(rows) || rows <= 0) {
    return 10;
  }
  const available = rows - LIST_CHROME_ROWS;
  return Math.min(20, Math.max(5, available));
}

/**
 * Rows left for a scrolling region after `chrome` fixed rows. Undefined when the
 * terminal height is unknown, so callers render everything.
 */
export function fitRows(rows: number | undefined, chrome: number): number | undefined {
  if (rows == null || !Number.isFinite(rows) || rows <= 0) {
    return undefined;
  }
  return Math.max(1, rows - chrome);
}

/** Lines a single-line string takes once wrapped to `columns` (approximate). */
export function wrappedLines(text: string, columns: number | undefined): number {
  if (!columns || columns <= 0) {
    return 1;
  }
  return Math.max(1, Math.ceil(text.length / columns));
}

function searchableText(entry: VaultEntry): string {
  const parts = [entry.name, TYPE_LABEL[entry.type]];
  if (entry.type === "password") {
    parts.push(entry.username, entry.url);
  } else if (entry.type === "apiKey") {
    parts.push(entry.url);
  } else if (entry.type === "note") {
    parts.push(entry.body);
  } else {
    parts.push(siteLabel(entry.site, entry.template), ...entry.links);
  }
  return parts.join("\n").toLowerCase();
}

export function filterEntries(entries: VaultEntry[], query: string): VaultEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return entries;
  }
  return entries.filter((entry) => searchableText(entry).includes(needle));
}

export function isPinned(entry: VaultEntry): boolean {
  return entry.pinned === true;
}

/** Pinned rows first; relative order inside each group is unchanged. */
export function sortPinnedFirst(entries: VaultEntry[]): VaultEntry[] {
  const pinned: VaultEntry[] = [];
  const rest: VaultEntry[] = [];
  for (const entry of entries) {
    if (isPinned(entry)) {
      pinned.push(entry);
    } else {
      rest.push(entry);
    }
  }
  return [...pinned, ...rest];
}

/** Case-insensitive A–Z ignoring punctuation ("@bob" sorts as "bob"), numbers natural ("2" before "10"). */
export const byName = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
  ignorePunctuation: true,
}).compare;

/** Type, filter, A–Z by name, then pin-sort (stable) — Home list order. */
export function listedEntries(
  entries: VaultEntry[],
  query: string,
  type: EntryType | null = null,
): VaultEntry[] {
  const ofType = type ? entries.filter((entry) => entry.type === type) : entries;
  return sortPinnedFirst(filterEntries(ofType, query).sort((a, b) => byName(a.name, b.name)));
}

/** Inclusive start, exclusive end — keeps `selected` inside the window. */
export function visibleWindow(
  total: number,
  selected: number,
  size: number,
): { start: number; end: number } {
  if (total <= 0 || size <= 0) {
    return { start: 0, end: 0 };
  }
  const window = Math.min(size, total);
  const index = Math.min(Math.max(selected, 0), total - 1);
  let start = Math.max(0, index - Math.floor((window - 1) / 2));
  let end = start + window;
  if (end > total) {
    end = total;
    start = Math.max(0, end - window);
  }
  return { start, end };
}

export function listStatus(selected: number, total: number, start: number, end: number): string {
  if (total === 0) {
    return "0 entries";
  }
  const position = Math.min(selected + 1, total);
  const range =
    start === 0 && end === total ? `${position}/${total}` : `${start + 1}–${end} of ${total}`;
  const above = start > 0 ? "↑ " : "";
  const below = end < total ? " ↓" : "";
  return `${above}${range}${below}`.trim();
}
