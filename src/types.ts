import type { SiteKey } from "./sites.js";

export type EntryType = "password" | "apiKey" | "note" | "bookmark";

export type PasswordFields = {
  type: "password";
  name: string;
  username: string;
  password: string;
  notes?: string;
  url: string;
  /** Base32 secret or `otpauth://totp/...` URI; see `src/totp.ts`. */
  totp?: string;
};

export type ApiKeyFields = {
  type: "apiKey";
  name: string;
  key: string;
  url: string;
};

export type NoteFields = {
  type: "note";
  name: string;
  body: string;
};

/** Links to other people's accounts on one site. Not secret, never masked. */
export type BookmarkFields = {
  type: "bookmark";
  name: string;
  site: SiteKey;
  /** Custom site URL with `{u}` for the handle; only when `site` is `other`. */
  template?: string;
  /** One handle or full URL per item. */
  links: string[];
};

export type EntryFields = (PasswordFields | ApiKeyFields | NoteFields | BookmarkFields) & {
  /** Lowercase labels. Omitted when the entry has none. */
  tags?: string[];
};

export type VaultEntry = EntryFields & {
  id: string;
  createdAt: string;
  /** When true, Home sorts this row above unpinned entries. */
  pinned?: boolean;
  /** Password entries: when the password last changed. Falls back to `createdAt`. */
  passwordChangedAt?: string;
  /** Password entries: replaced passwords, newest first, capped at `PASSWORD_HISTORY_LIMIT`. */
  passwordHistory?: PasswordHistoryItem[];
};

export type PasswordHistoryItem = {
  password: string;
  /** When this password was replaced. */
  replacedAt: string;
};

export type VaultPayload = {
  entries: VaultEntry[];
  /** Sealed under its own passphrase; see `src/secretSequence.ts`. */
  secret?: VaultEnvelope;
};

export type VaultEnvelope = {
  version: 1;
  kdf: "scrypt";
  salt: string;
  iv: string;
  authTag: string;
  data: string;
};

export type VaultSession = {
  masterPassword: string;
  salt: string;
  payload: VaultPayload;
};
