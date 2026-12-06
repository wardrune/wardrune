import type { PasswordFields, VaultEntry } from "./types.js";

export type PasswordEntry = Extract<VaultEntry, PasswordFields>;

/**
 * Exact-origin key for browser fill: `https://host[:port]`, one leading `www.`
 * dropped. `URL` puts IDN hosts in punycode, so a lookalike like `аpple.com`
 * becomes `xn--pple-43d.com` and never equals `apple.com`. A bare host
 * (`github.com`) is read as https. Null for anything that is not http(s).
 * ponytail: no subdomain or eTLD+1 matching; shared hosts (*.github.io) make it unsafe.
 */
export function originKey(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return null;
  const host = url.hostname.replace(/^www\./, "");
  return `${url.protocol}//${host}${url.port ? `:${url.port}` : ""}`;
}

/** Password entries whose `url` has exactly the page's origin key. The page URL needs its scheme. */
export function matchEntries(entries: readonly VaultEntry[], pageUrl: string): PasswordEntry[] {
  const page = /^https?:\/\//i.test(pageUrl) ? originKey(pageUrl) : null;
  if (!page) return [];
  return entries.filter(
    (entry): entry is PasswordEntry =>
      entry.type === "password" && originKey(entry.url ?? "") === page,
  );
}
