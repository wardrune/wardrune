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
  return revealed ? value : maskSecret(value);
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
