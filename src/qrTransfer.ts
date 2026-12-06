import { createCipheriv, randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import type { PasswordFields } from "./types.js";

export const RECEIVE_WINDOW_MS = 120_000;
export const PAYLOAD_LIMIT = 512;
const MAX_ADDRESSES = 8;

export class QrTransferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QrTransferError";
  }
}

/** `secret` marks a password for the iPhone's hidden list; it is sealed with the rest. */
export function encodePassword(
  fields: PasswordFields & { tags?: string[] },
  { secret = false }: { secret?: boolean } = {},
): Buffer {
  const { name, username, password, url, tags = [] } = fields;
  const payload = Buffer.from(
    JSON.stringify({ name, username, password, url, tags, ...(secret ? { secret: true } : {}) }),
    "utf8",
  );
  if (payload.length > PAYLOAD_LIMIT) {
    throw new QrTransferError("This password entry is too large for a QR transfer (512 bytes).");
  }
  return payload;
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
  if (payload.length > PAYLOAD_LIMIT) {
    throw new QrTransferError("This password entry is too large for a QR transfer (512 bytes).");
  }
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
