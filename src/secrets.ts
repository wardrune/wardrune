import { siteLabel } from "./sites.js";
import { plainText } from "./vault.js";
import type { VaultEntry } from "./types.js";

export type DetailField = {
  label: string;
  value: string;
  secret?: boolean;
};

export function maskSecret(value: string): string {
  return value.replace(/[^\n]/g, "•");
}

export function displaySecret(value: string, revealed: boolean): string {
  if (!value) {
    return "—";
  }
  return revealed ? plainText(value) : maskSecret(value);
}

export function detailFields(entry: VaultEntry, revealed: boolean): DetailField[] {
  if (entry.type === "password") {
    return [
      { label: "username", value: entry.username || "—" },
      {
        label: "password",
        value: displaySecret(entry.password, revealed),
        secret: true,
      },
      { label: "url", value: entry.url || "—" },
      ...(entry.totp
        ? [{ label: "totp", value: displaySecret(entry.totp, revealed), secret: true }]
        : []),
      ...(entry.notes
        ? [{ label: "notes", value: displaySecret(entry.notes, revealed), secret: true }]
        : []),
    ];
  }
  if (entry.type === "apiKey") {
    return [
      {
        label: "key",
        value: displaySecret(entry.key, revealed),
        secret: true,
      },
      { label: "url", value: entry.url || "—" },
      ...(entry.expiresAt ? [{ label: "expires", value: entry.expiresAt }] : []),
    ];
  }
  if (entry.type === "bookmark") {
    return [
      { label: "site", value: siteLabel(entry.site, entry.template) },
      { label: "links", value: String(entry.links.length) },
    ];
  }
  return [
    {
      label: "body",
      value: displaySecret(entry.body, revealed),
      secret: true,
    },
  ];
}
