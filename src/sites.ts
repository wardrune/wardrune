import type { EntryFields } from "./types.js";

/** Profile URL templates for bookmark entries; `{u}` is the handle. */
export const SITES = {
  tiktok: { label: "TikTok", template: "https://www.tiktok.com/@{u}" },
  instagram: { label: "Instagram", template: "https://www.instagram.com/{u}" },
  x: { label: "X", template: "https://x.com/{u}" },
  youtube: { label: "YouTube", template: "https://www.youtube.com/@{u}" },
  twitch: { label: "Twitch", template: "https://www.twitch.tv/{u}" },
  github: { label: "GitHub", template: "https://github.com/{u}" },
  reddit: { label: "Reddit", template: "https://www.reddit.com/user/{u}" },
  threads: { label: "Threads", template: "https://www.threads.net/@{u}" },
  bluesky: { label: "Bluesky", template: "https://bsky.app/profile/{u}" },
  other: { label: "Other", template: null },
} as const satisfies Record<string, { label: string; template: string | null }>;

export type SiteKey = keyof typeof SITES;

export const SITE_KEYS = Object.keys(SITES) as SiteKey[];

export function isSiteKey(value: unknown): value is SiteKey {
  return typeof value === "string" && Object.hasOwn(SITES, value);
}

export function cycleSite(current: SiteKey, direction: 1 | -1): SiteKey {
  const index = SITE_KEYS.indexOf(current);
  return SITE_KEYS[(index + direction + SITE_KEYS.length) % SITE_KEYS.length];
}

/** The line as an http(s) URL, or null. */
export function asWebUrl(line: string): string | null {
  const trimmed = line.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Display handle: a bare handle loses its leading `@`; URLs pass through. */
export function handleOf(line: string): string {
  const trimmed = line.trim();
  return asWebUrl(trimmed) ? trimmed : trimmed.replace(/^@+/, "");
}

/**
 * URL for one bookmark line. Full http(s) URLs pass through; a handle fills
 * the site template. Null when there is nothing openable (empty line, or a
 * handle on `other`).
 */
export function linkUrl(site: SiteKey, line: string, template?: string): string | null {
  const direct = asWebUrl(line);
  if (direct) {
    return direct;
  }
  const handle = handleOf(line);
  const pattern = siteTemplate(site, template);
  if (!handle || !pattern) {
    return null;
  }
  return asWebUrl(pattern.replace("{u}", encodeURIComponent(handle)));
}

/**
 * Custom sites are bookmarks on `other` with their own `template`, stored in
 * the encrypted vault, never in source.
 * ponytail: no separate site list; a custom site lives as long as a bookmark uses it.
 */
export function siteTemplate(site: SiteKey, template?: string): string | null {
  return site === "other" ? (template ?? null) : SITES[site].template;
}

/** The trimmed template if it is an http(s) URL with one `{u}`, else null. */
export function parseTemplate(text: string): string | null {
  const trimmed = text.trim();
  return trimmed.split("{u}").length === 2 && asWebUrl(trimmed.replace("{u}", "u"))
    ? trimmed
    : null;
}

export function siteLabel(site: SiteKey, template?: string): string {
  if (site !== "other" || !template) {
    return SITES[site].label;
  }
  try {
    return new URL(template.replace("{u}", "u")).hostname.replace(/^www\./, "");
  } catch {
    return SITES.other.label;
  }
}

/** Distinct custom templates already used by bookmarks in the vault. */
export function customTemplates(entries: readonly EntryFields[]): string[] {
  const found = entries.flatMap((entry) =>
    entry.type === "bookmark" && entry.site === "other" && entry.template ? [entry.template] : [],
  );
  return [...new Set(found)];
}

export type SiteChoice = { site: SiteKey; template?: string };

/** Built-in presets, then the vault's custom templates, then plain `other`. */
export function cycleSiteChoice(
  current: SiteChoice,
  templates: readonly string[],
  direction: 1 | -1,
): SiteChoice {
  const choices: SiteChoice[] = [
    ...SITE_KEYS.filter((key) => key !== "other").map((site) => ({ site })),
    ...templates.map((template) => ({ site: "other" as const, template })),
    { site: "other" },
  ];
  const index = choices.findIndex(
    (choice) =>
      choice.site === current.site &&
      (current.site !== "other" || (choice.template ?? "") === (current.template ?? "")),
  );
  // An unsaved, typed template is not in the list; step from plain `other`.
  const from = index === -1 ? choices.length - 1 : index;
  return choices[(from + direction + choices.length) % choices.length];
}

/** Preset whose key or label appears in the entry name, else `other`. */
export function guessSite(name: string): SiteKey {
  const lower = name.toLowerCase();
  for (const key of SITE_KEYS) {
    if (key === "other") {
      continue;
    }
    // "x" is too short to match inside words; require it standalone.
    const words = key === "x" ? lower.split(/[^a-z0-9]+/) : null;
    if (words ? words.includes("x") || words.includes("twitter") : lower.includes(key)) {
      return key;
    }
  }
  return "other";
}

/** Split a note body (or form text) into bookmark lines. */
export function linesToLinks(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
