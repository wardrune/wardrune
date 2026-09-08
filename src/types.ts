export type EntryFields = {
  name: string;
  username: string;
  password: string;
  url: string;
};

export type VaultEntry = EntryFields & {
  id: string;
  createdAt: string;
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
