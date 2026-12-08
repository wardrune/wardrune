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
  /** Local date `YYYY-MM-DD` the key stops working (TIM-182). Omitted = no expiry. */
  expiresAt?: string;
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
  /** Agent Broker (TIM-177): methods this credential may use. Omitted = any. */
  agentMethods?: string[];
  /** Agent Broker (TIM-177): path patterns (`*` one segment, `**` any) it may reach. Omitted = any. */
  agentPaths?: string[];
  /** Agent Broker (TIM-181): reply fields (dotted JSON paths) kept as short-lived credentials, never shown to the agent. */
  agentReturns?: string[];
};

/** A small file sealed inside the vault (recovery codes, SSH keys, licenses). */
export type Attachment = {
  id: string;
  name: string;
  /** Bytes before base64. */
  size: number;
  addedAt: string;
  /** Base64 file content. */
  data: string;
};

export type VaultEntry = EntryFields & {
  id: string;
  createdAt: string;
  /** When true, Home sorts this row above unpinned entries. */
  pinned?: boolean;
  /** Password entries: when the password last changed. Falls back to `createdAt`. */
  passwordChangedAt?: string;
  /** Omitted when the entry has none. */
  attachments?: Attachment[];
  /** Password entries: replaced passwords, newest first, capped at `PASSWORD_HISTORY_LIMIT`. */
  passwordHistory?: PasswordHistoryItem[];
};

/** An entry as it was before an edit or delete (TIM-176). Capped; see `ENTRY_VERSION_LIMIT`. */
export type EntryVersion = {
  savedAt: string;
  reason: "edit" | "delete";
  entry: VaultEntry;
};

export type PasswordHistoryItem = {
  password: string;
  /** When this password was replaced. */
  replacedAt: string;
};

/** One agent request that ran with a credential (TIM-161). */
export type AgentLogItem = {
  at: string;
  name: string;
  origin: string;
  method: string;
  path: string;
  /** HTTP status, or null when curl failed or nothing ran. */
  status: number | null;
  /**
   * Approved at the prompt or under an earlier lease; refused there; or `blocked` without a
   * prompt for falling outside the entry's method/path limits (TIM-177). Refused: nothing ran.
   */
  via: "prompt" | "lease" | "denied" | "timeout" | "blocked";
};

export type VaultPayload = {
  entries: VaultEntry[];
  /** Sealed under its own passphrase; see `src/secretSequence.ts`. */
  secret?: VaultEnvelope;
  /** User-chosen key sequence; see `src/secretSequence.ts`. */
  sequence?: string[];
  /** Inner vault only: keep the main vault's look; see `src/ui/theme.ts`. */
  plainLook?: true;
  /** Agent Broker uses, oldest first, capped; see `src/agentGate.ts`. Never secrets or bodies. */
  agentLog?: AgentLogItem[];
  /** This install's share keys (TIM-175); created on first use. See `src/share.ts`. */
  identity?: Identity;
  /** Public keys of people this vault shares with; see `src/share.ts`. */
  contacts?: Contact[];
  /** Earlier entry versions, newest first; main vault only. See `updateEntry`/`deleteEntry`. */
  versions?: EntryVersion[];
};

/** X25519 (sealing) and Ed25519 (signing) keys, base64url raw (JWK `d` / `x`). */
export type Identity = {
  x25519: { d: string; x: string };
  ed25519: { d: string; x: string };
};

/** A trusted public key pair, base64url raw. */
export type Contact = { name: string; x25519: string; ed25519: string };

type EnvelopeBody = {
  kdf: "scrypt";
  salt: string;
  iv: string;
  authTag: string;
  data: string;
};

/**
 * v1: fixed scrypt params, no AAD (read only). v2: params stored and bound as GCM AAD.
 * v3: v2 plus the second factors mixed into the key, also bound as AAD.
 */
export type VaultEnvelope =
  | ({ version: 1 } & EnvelopeBody)
  | ({ version: 2; N: number; r: number; p: number } & EnvelopeBody)
  | ({ version: 3; N: number; r: number; p: number; factors: Factor[] } & EnvelopeBody);

export type Factor = "keyfile" | "yubikey";

/** Second-factor material for the current salt (keyfile hash ‖ YubiKey response). Zeroed on lock. */
export type SessionFactor = { names: Factor[]; bytes: Buffer };

export type VaultSession = {
  /** scrypt-derived AES key for `salt` + `kdf`. Never the master password; zeroed on lock. */
  key: Buffer;
  kdf: { N: number; r: number; p: number };
  salt: string;
  payload: VaultPayload;
  /** Set while a second factor is on; lets password re-checks work without the keyfile or a tap. */
  factor?: SessionFactor;
};
