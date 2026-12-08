import { createCipheriv, randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { linkUrl } from "./sites.js";
import type { BookmarkFields, PasswordFields, VaultEntry } from "./types.js";

export const RECEIVE_WINDOW_MS = 120_000;
export const PAYLOAD_LIMIT = 512;
/** Send all: the sealed batch travels over the pinned TLS socket, not in the QR. */
export const BATCH_LIMIT = 1024 * 1024;
const MAX_ADDRESSES = 8;

export class QrTransferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QrTransferError";
  }
}

const TOO_LARGE = `This entry is too large for a QR transfer (${PAYLOAD_LIMIT} bytes).`;
export const TOTP_TOO_LARGE = `This entry's TOTP secret takes it past the QR transfer limit (${PAYLOAD_LIMIT} bytes).`;
export const BOOKMARK_TOO_LARGE = `This bookmark has too many links for one QR transfer (${PAYLOAD_LIMIT} bytes). Split it into smaller bookmarks to send it.`;

function encode(value: object, tooLarge = TOO_LARGE): Buffer {
  const payload = Buffer.from(JSON.stringify(value), "utf8");
  if (payload.length > PAYLOAD_LIMIT) throw new QrTransferError(tooLarge);
  return payload;
}

/** `secret` marks an entry for the iPhone's hidden list; it is sealed with the rest. */
export function encodePassword(
  fields: PasswordFields & { tags?: string[] },
  { secret = false }: { secret?: boolean } = {},
): Buffer {
  const { name, username, password, url, tags = [] } = fields;
  const totp = fields.totp?.trim();
  const base = { name, username, password, url, tags, ...(secret ? { secret: true } : {}) };
  if (!totp) return encode(base);
  encode(base).fill(0); // too large even without the TOTP: the plain message
  return encode({ ...base, totp }, TOTP_TOO_LARGE);
}

/**
 * Bookmarks travel as `kind: "bookmark"` with every line resolved to an
 * http(s) URL; lines with nothing to open are dropped. No `kind` means a password.
 * ponytail: one QR only; the 512-byte limit caps the links, split across QRs if that bites.
 */
export function encodeBookmark(
  fields: BookmarkFields & { tags?: string[] },
  { secret = false }: { secret?: boolean } = {},
): Buffer {
  const { name, site, template, tags = [] } = fields;
  const links = fields.links.flatMap((line) => linkUrl(site, line, template) ?? []);
  return encode(
    { kind: "bookmark", name, links, tags, ...(secret ? { secret: true } : {}) },
    BOOKMARK_TOO_LARGE,
  );
}

export type SendableEntry = Extract<VaultEntry, { type: "password" | "bookmark" }>;

export function encodeEntry(entry: SendableEntry, secret = false): Buffer {
  return entry.type === "bookmark"
    ? encodeBookmark(entry, { secret })
    : encodePassword(entry, { secret });
}

export function sendableEntries(entries: readonly VaultEntry[]): SendableEntry[] {
  return entries.filter(
    (entry): entry is SendableEntry => entry.type === "password" || entry.type === "bookmark",
  );
}

/**
 * Every entry as the single-transfer JSON plus its vault `id`, which the iPhone
 * upserts by. Callers pass the open vault only; nothing here is marked `secret`.
 */
export function encodeBatch(entries: readonly SendableEntry[]): Buffer {
  const items = entries.map((entry) => {
    const { name, tags = [] } = entry;
    if (entry.type === "bookmark") {
      const links = entry.links.flatMap((line) => linkUrl(entry.site, line, entry.template) ?? []);
      return { id: entry.id, kind: "bookmark", name, links, tags };
    }
    const totp = entry.totp?.trim();
    const { username, password, url } = entry;
    return { id: entry.id, name, username, password, url, tags, ...(totp ? { totp } : {}) };
  });
  const payload = Buffer.from(JSON.stringify({ kind: "batch", entries: items }), "utf8");
  if (payload.length > BATCH_LIMIT) {
    payload.fill(0);
    throw new QrTransferError("This vault is too large to send to iPhone in one transfer.");
  }
  return payload;
}

/** What the QR carries for a batch: the count, so the phone knows to read the socket. */
export function encodeBatchOffer(count: number): Buffer {
  return encode({ kind: "batch", count });
}

/** The batch sealed with the QR's content key, bound to this transfer's token. */
export function sealBatch(payload: Buffer, key: Buffer, token: Buffer): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.concat([Buffer.from("WRB1"), token]));
  return Buffer.concat([nonce, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
}

export function isPrivateIPv4(address: string): boolean {
  const [first, second] = address.split(".").map(Number);
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

export function localAddresses(): string[] {
  const addresses = Object.values(networkInterfaces())
    .flatMap((interfaces) => interfaces ?? [])
    .filter(
      ({ address, family, internal }) => !internal && family === "IPv4" && isPrivateIPv4(address),
    )
    .map(({ address }) => address);
  return [...new Set(addresses)].slice(0, MAX_ADDRESSES);
}

export function sealPassword(
  payload: Buffer,
  key: Buffer,
  transfer: {
    token: Buffer;
    expiresAt: number;
    port: number;
    addresses: string[];
    fingerprint: Buffer;
  },
): string {
  if (payload.length > PAYLOAD_LIMIT) throw new QrTransferError(TOO_LARGE);
  const addresses = Buffer.from(
    transfer.addresses.flatMap((address) => address.split(".").map(Number)),
  );
  const header = [
    "WRQR2",
    transfer.token.toString("base64url"),
    transfer.expiresAt,
    transfer.port,
    addresses.toString("base64url"),
    transfer.fingerprint.toString("base64url"),
  ].join(".");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(header));
  const packet = Buffer.concat([
    nonce,
    cipher.update(payload),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `${header}.${packet.toString("base64url")}`;
}
