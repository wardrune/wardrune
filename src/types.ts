export type EntryType = "password" | "apiKey" | "note";

export type PasswordFields = {
  type: "password";
  name: string;
  username: string;
  password: string;
  url: string;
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

export type EntryFields = PasswordFields | ApiKeyFields | NoteFields;

export type VaultEntry = EntryFields & {
  id: string;
  createdAt: string;
  /** When true, Home sorts this row above unpinned entries. */
  pinned?: boolean;
};

export type VaultPayload = {
  entries: VaultEntry[];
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
