import crypto from "node:crypto";

/**
 * Shamir K-of-N secret sharing over GF(256) (TIM-187), and the printed share format.
 * Fewer than K shares say nothing about the secret, not even its length (padded to 32 bytes).
 */

// GF(256) with the AES polynomial x^8 + x^4 + x^3 + x + 1, generator 3.
const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  EXP[i + 255] = x;
  LOG[x] = i;
  x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0);
}

function mul(a: number, b: number): number {
  return a && b ? EXP[LOG[a] + LOG[b]] : 0;
}

function div(a: number, b: number): number {
  return a ? EXP[LOG[a] + 255 - LOG[b]] : 0;
}

/** Share i (0-based) is the polynomial at x = i + 1. */
export function splitSecret(secret: Buffer, k: number, n: number): Buffer[] {
  if (!Number.isInteger(k) || !Number.isInteger(n) || k < 2 || n < k || n > 255) {
    throw new RangeError("Need 2 <= K <= N <= 255");
  }
  const shares = Array.from({ length: n }, () => Buffer.alloc(secret.length));
  const coeffs = crypto.randomBytes((k - 1) * secret.length);
  try {
    for (let byte = 0; byte < secret.length; byte++) {
      for (let x = 1; x <= n; x++) {
        // Horner, highest coefficient first.
        let y = 0;
        for (let c = k - 2; c >= 0; c--) y = mul(y, x) ^ coeffs[byte * (k - 1) + c];
        shares[x - 1][byte] = mul(y, x) ^ secret[byte];
      }
    }
  } finally {
    coeffs.fill(0);
  }
  return shares;
}

/** Lagrange interpolation at x = 0. Any K distinct points give the secret; fewer give noise. */
export function combineShares(points: readonly { x: number; y: Buffer }[]): Buffer {
  const out = Buffer.alloc(points[0]?.y.length ?? 0);
  for (const { x, y } of points) {
    let basis = 1;
    for (const other of points) {
      if (other.x !== x) basis = mul(basis, div(other.x, other.x ^ x));
    }
    for (let byte = 0; byte < out.length; byte++) out[byte] ^= mul(y[byte], basis);
  }
  return out;
}

export class InvalidShareError extends Error {
  constructor(message = "This is not a Wardrune recovery share") {
    super(message);
    this.name = "InvalidShareError";
  }
}

export class ShareChecksumError extends Error {
  constructor() {
    super("Share checksum does not match: check it for typos");
    this.name = "ShareChecksumError";
  }
}

export class ShareSetMismatchError extends Error {
  constructor(message = "These shares come from different sets: use shares printed together") {
    super(message);
    this.name = "ShareSetMismatchError";
  }
}

export class NotEnoughSharesError extends Error {
  constructor(need: number) {
    super(`Need ${need} different shares from the same set`);
    this.name = "NotEnoughSharesError";
  }
}

export type RecoveryShare = {
  k: number;
  n: number;
  x: number;
  set: string;
  vault: string;
  data: Buffer;
  checksum: string;
  text: string;
};

const PREFIX = "wsh1";
const BLOCK = 32;
const MAX_SECRET = 1024;

function checksum(body: string): string {
  return crypto.createHash("sha256").update(body).digest("hex").slice(0, 8);
}

/**
 * `wsh1-K-N-X-set-vault-data-check`: version, threshold, count, share number,
 * random set id, vault fingerprint, share bytes (hex), first 8 hex of SHA-256 of the rest.
 */
export function makeShares(password: string, k: number, n: number, vault: string): string[] {
  const bytes = Buffer.from(password, "utf8");
  if (!bytes.length || bytes.length > MAX_SECRET) {
    bytes.fill(0);
    throw new RangeError("Master password is empty or too long to split");
  }
  const secret = Buffer.alloc(Math.ceil((bytes.length + 2) / BLOCK) * BLOCK);
  secret.writeUInt16BE(bytes.length);
  bytes.copy(secret, 2);
  bytes.fill(0);
  const set = crypto.randomBytes(4).toString("hex");
  try {
    return splitSecret(secret, k, n).map((data, i) => {
      const body = [PREFIX, k, n, i + 1, set, vault, data.toString("hex")].join("-");
      data.fill(0);
      return `${body}-${checksum(body)}`;
    });
  } finally {
    secret.fill(0);
  }
}

/** Spaces and line breaks are ignored, so a share can be typed in groups. */
export function parseShare(input: string): RecoveryShare {
  const text = input.replace(/\s+/g, "").toLowerCase();
  const parts = text.split("-");
  if (parts.length !== 8 || parts[0] !== PREFIX) throw new InvalidShareError();
  const [, k, n, x, set, vault, data, sum] = parts;
  if (checksum(parts.slice(0, 7).join("-")) !== sum) throw new ShareChecksumError();
  const [kn, nn, xn] = [k, n, x].map(Number);
  if (
    !/^[0-9a-f]{8}$/.test(set) ||
    !/^[0-9a-f]{8}$/.test(vault) ||
    !/^([0-9a-f]{2})+$/.test(data) ||
    (data.length / 2) % BLOCK !== 0 ||
    ![kn, nn, xn].every(Number.isInteger) ||
    kn < 2 ||
    nn < kn ||
    nn > 255 ||
    xn < 1 ||
    xn > nn
  ) {
    throw new InvalidShareError();
  }
  return { k: kn, n: nn, x: xn, set, vault, data: Buffer.from(data, "hex"), checksum: sum, text };
}

/** Check `shares` belong together (and to `vault` when given) and rebuild the master password. */
export function recoverPassword(shares: readonly RecoveryShare[], vault?: string): string {
  const [first] = shares;
  if (!first) throw new NotEnoughSharesError(2);
  for (const share of shares) {
    if (vault !== undefined && share.vault !== vault) {
      throw new ShareSetMismatchError(
        `Share ${share.x} is for a different vault (${share.vault}, this vault is ${vault})`,
      );
    }
    if (
      share.set !== first.set ||
      share.vault !== first.vault ||
      share.k !== first.k ||
      share.n !== first.n ||
      share.data.length !== first.data.length
    ) {
      throw new ShareSetMismatchError();
    }
  }
  const distinct = [...new Map(shares.map((share) => [share.x, share])).values()];
  if (distinct.length < first.k) throw new NotEnoughSharesError(first.k);
  const secret = combineShares(distinct.slice(0, first.k).map(({ x, data }) => ({ x, y: data })));
  try {
    const length = secret.readUInt16BE(0);
    // A share with a good checksum but from a different split would land here.
    if (length === 0 || length > secret.length - 2) throw new ShareSetMismatchError();
    return secret.subarray(2, 2 + length).toString("utf8");
  } finally {
    secret.fill(0);
  }
}
