import crypto from "node:crypto";
import type { Contact, EntryFields, Identity, VaultEntry } from "./types.js";
import { normalizeEntry } from "./vault.js";

/**
 * Sealed share bundles (TIM-175). Each vault holds an X25519 + Ed25519 identity.
 * A bundle is AES-256-GCM under HKDF(X25519(ephemeral, recipient)), with the header as AAD,
 * and the whole bundle is signed by the sender's Ed25519 key. One fresh key per bundle.
 */

export const SHARE_FORMAT = "wardrune-share";
const SHARE_VERSION = 1;
const KEY_PREFIX = "wrk1";

export class ShareFormatError extends Error {
  constructor() {
    super("Not a valid Wardrune share bundle");
    this.name = "ShareFormatError";
  }
}

export class ShareTamperedError extends Error {
  constructor() {
    super("Share bundle signature or contents do not check out. Nothing imported.");
    this.name = "ShareTamperedError";
  }
}

export class ShareRecipientError extends Error {
  constructor() {
    super("This share bundle was sealed for a different vault");
    this.name = "ShareRecipientError";
  }
}

export class ShareSenderUnknownError extends Error {
  constructor(fingerprint: string) {
    super(`Share bundle is from an unknown key ${fingerprint}. Trust the sender first.`);
    this.name = "ShareSenderUnknownError";
  }
}

export class ShareExpiredError extends Error {
  constructor() {
    super("This share bundle has expired");
    this.name = "ShareExpiredError";
  }
}

export class PublicKeyFormatError extends Error {
  constructor() {
    super(`Not a Wardrune public key (expected ${KEY_PREFIX}.…)`);
    this.name = "PublicKeyFormatError";
  }
}

export class ContactNotFoundError extends Error {
  constructor(name: string) {
    super(`No trusted contact named ${name}`);
    this.name = "ContactNotFoundError";
  }
}

export class ContactNameError extends Error {
  constructor() {
    super("Contact name is required");
    this.name = "ContactNameError";
  }
}

export class ContactExistsError extends Error {
  constructor(name: string) {
    super(`A contact named ${name} already exists`);
    this.name = "ContactExistsError";
  }
}

type PublicKeys = Pick<Contact, "x25519" | "ed25519">;

const b64 = (buf: Buffer) => buf.toString("base64url");
const isRaw32 = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9_-]{43}$/.test(value) &&
  Buffer.from(value, "base64url").length === 32;

function rawPair(type: "x25519" | "ed25519"): { d: string; x: string } {
  const { d, x } = crypto.generateKeyPairSync(type as "x25519").privateKey.export({
    format: "jwk",
  });
  if (!d || !x) throw new Error("Key generation failed");
  return { d, x };
}

export function newIdentity(): Identity {
  return { x25519: rawPair("x25519"), ed25519: rawPair("ed25519") };
}

export function publicKeys(identity: Identity): PublicKeys {
  return { x25519: identity.x25519.x, ed25519: identity.ed25519.x };
}

/** One line to hand to the other person: `wrk1.<x25519>.<ed25519>`. */
export function publicKeyText(keys: PublicKeys): string {
  return `${KEY_PREFIX}.${keys.x25519}.${keys.ed25519}`;
}

export function parsePublicKey(text: string): PublicKeys {
  const [prefix, x25519, ed25519, ...rest] = text.trim().split(".");
  if (prefix !== KEY_PREFIX || rest.length || !isRaw32(x25519) || !isRaw32(ed25519)) {
    throw new PublicKeyFormatError();
  }
  return { x25519, ed25519 };
}

/** What two people read aloud to each other: SHA-256 of both keys, 80 bits in groups of 4. */
export function fingerprint(keys: PublicKeys): string {
  const hex = crypto
    .createHash("sha256")
    .update(Buffer.from(keys.x25519, "base64url"))
    .update(Buffer.from(keys.ed25519, "base64url"))
    .digest("hex")
    .slice(0, 20);
  return hex.match(/.{4}/g)?.join(" ") ?? hex;
}

const jwk = (crv: "X25519" | "Ed25519", x: string, d?: string) =>
  d
    ? crypto.createPrivateKey({ key: { kty: "OKP", crv, x, d }, format: "jwk" })
    : crypto.createPublicKey({ key: { kty: "OKP", crv, x }, format: "jwk" });

function shareKey(shared: Buffer, epk: string, recipient: string): Buffer {
  // An all-zero secret means a low-order public key; refuse it rather than encrypt under zeros.
  if (shared.every((byte) => byte === 0)) throw new ShareTamperedError();
  const salt = Buffer.concat([Buffer.from(epk, "base64url"), Buffer.from(recipient, "base64url")]);
  return Buffer.from(crypto.hkdfSync("sha256", shared, salt, "wardrune-share-v1", 32));
}

type Bundle = {
  format: typeof SHARE_FORMAT;
  version: typeof SHARE_VERSION;
  from: PublicKeys;
  /** Recipient's X25519 public key. */
  to: string;
  epk: string;
  expiresAt: string | null;
  iv: string;
  data: string;
  tag: string;
  sig: string;
};

const header = (b: Omit<Bundle, "iv" | "data" | "tag" | "sig">) =>
  Buffer.from(
    JSON.stringify([b.format, b.version, b.from.x25519, b.from.ed25519, b.to, b.epk, b.expiresAt]),
  );
const signed = (b: Omit<Bundle, "sig">) =>
  Buffer.from(JSON.stringify([header(b).toString(), b.iv, b.data, b.tag]));

/** Fields only: no id, dates, pin, password history or attachments leave the vault. */
export function shareFields(entry: VaultEntry): EntryFields {
  const {
    id: _id,
    createdAt: _createdAt,
    pinned: _pinned,
    passwordChangedAt: _changed,
    passwordHistory: _history,
    attachments: _attachments,
    ...fields
  } = entry;
  return fields;
}

/** Seal `entries` to `recipient`, signed by `identity`. Returns the `.wrs` file text. */
export function sealShare(
  identity: Identity,
  recipient: PublicKeys,
  entries: VaultEntry[],
  expiresAt?: Date,
): string {
  const eph = crypto.generateKeyPairSync("x25519");
  const epk = eph.publicKey.export({ format: "jwk" }).x as string;
  const key = shareKey(
    crypto.diffieHellman({
      privateKey: eph.privateKey,
      publicKey: jwk("X25519", recipient.x25519),
    }),
    epk,
    recipient.x25519,
  );
  const head = {
    format: SHARE_FORMAT,
    version: SHARE_VERSION,
    from: publicKeys(identity),
    to: recipient.x25519,
    epk,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
  } as const;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header(head));
  const plain = Buffer.from(JSON.stringify({ entries: entries.map(shareFields) }));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  key.fill(0);
  const body = { ...head, iv: b64(iv), data: b64(data), tag: b64(cipher.getAuthTag()) };
  const sig = crypto.sign(
    null,
    signed(body),
    jwk("Ed25519", identity.ed25519.x, identity.ed25519.d),
  );
  return `${JSON.stringify({ ...body, sig: b64(sig) }, null, 2)}\n`;
}

function parseBundle(raw: string): Bundle {
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(raw);
  } catch {
    throw new ShareFormatError();
  }
  const from = b?.from as Record<string, unknown> | undefined;
  const isB64 = (value: unknown): value is string =>
    typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
  if (
    !b ||
    typeof b !== "object" ||
    b.format !== SHARE_FORMAT ||
    b.version !== SHARE_VERSION ||
    !from ||
    !isRaw32(from.x25519) ||
    !isRaw32(from.ed25519) ||
    !isRaw32(b.to) ||
    !isRaw32(b.epk) ||
    !(b.expiresAt === null || typeof b.expiresAt === "string") ||
    !isB64(b.iv) ||
    !isB64(b.data) ||
    !isB64(b.tag) ||
    !isB64(b.sig)
  ) {
    throw new ShareFormatError();
  }
  return b as Bundle;
}

/**
 * Check and open a `.wrs` bundle. Order: recipient, known sender, signature, expiry, decrypt.
 * Returns the sender contact and the entry fields; nothing is written here.
 */
export function openShare(
  raw: string,
  identity: Identity | undefined,
  contacts: readonly Contact[],
  now = new Date(),
): { from: Contact; entries: EntryFields[] } {
  const b = parseBundle(raw);
  if (!identity || b.to !== identity.x25519.x) throw new ShareRecipientError();
  const from = contacts.find((c) => c.x25519 === b.from.x25519 && c.ed25519 === b.from.ed25519);
  if (!from) throw new ShareSenderUnknownError(fingerprint(b.from));
  const { sig, ...body } = b;
  if (
    !crypto.verify(null, signed(body), jwk("Ed25519", from.ed25519), Buffer.from(sig, "base64url"))
  )
    throw new ShareTamperedError();
  if (b.expiresAt !== null) {
    const expires = Date.parse(b.expiresAt);
    if (!Number.isFinite(expires) || expires <= now.getTime()) throw new ShareExpiredError();
  }

  let plain: unknown;
  try {
    const key = shareKey(
      crypto.diffieHellman({
        privateKey: jwk("X25519", identity.x25519.x, identity.x25519.d),
        publicKey: jwk("X25519", b.epk),
      }),
      b.epk,
      b.to,
    );
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(b.iv, "base64url"));
    key.fill(0);
    decipher.setAAD(header(b));
    decipher.setAuthTag(Buffer.from(b.tag, "base64url"));
    const data = Buffer.from(b.data, "base64url");
    plain = JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
  } catch {
    throw new ShareTamperedError();
  }
  const list = (plain as { entries?: unknown })?.entries;
  if (!Array.isArray(list)) throw new ShareFormatError();
  const entries = list.map((item) => {
    try {
      return shareFields(normalizeEntry({ ...item, id: "", createdAt: "" }));
    } catch {
      throw new ShareFormatError();
    }
  });
  return { from, entries };
}

/**
 * Keep a stored identity only if every key part is well formed.
 * ponytail: a damaged one is dropped and the next share makes a new key (contacts must re-trust);
 * refuse the vault instead if that ever shows up outside corruption.
 */
export function parseIdentity(raw: unknown): Identity | undefined {
  const r = raw as Identity | undefined;
  return r &&
    isRaw32(r.x25519?.d) &&
    isRaw32(r.x25519?.x) &&
    isRaw32(r.ed25519?.d) &&
    isRaw32(r.ed25519?.x)
    ? { x25519: { d: r.x25519.d, x: r.x25519.x }, ed25519: { d: r.ed25519.d, x: r.ed25519.x } }
    : undefined;
}

export function parseContacts(raw: unknown): Contact[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (c): c is Contact =>
        !!c && typeof c.name === "string" && isRaw32(c.x25519) && isRaw32(c.ed25519),
    )
    .map(({ name, x25519, ed25519 }) => ({ name, x25519, ed25519 }));
}
