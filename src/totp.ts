import { createHmac } from "node:crypto";

export type TotpParams = {
  key: Buffer;
  digits: number;
  period: number;
  algorithm: "sha1" | "sha256" | "sha512";
};

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32; spaces, dashes, case and `=` padding are ignored. Null if invalid. */
export function decodeBase32(input: string): Buffer | null {
  const clean = input.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!clean) return null;
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  return bytes.length > 0 ? Buffer.from(bytes) : null;
}

/** A base32 secret or an `otpauth://totp/...` URI. Null when unusable. */
export function parseTotp(input: string): TotpParams | null {
  const text = input.trim();
  if (!/^otpauth:/i.test(text)) {
    const key = decodeBase32(text);
    return key ? { key, digits: 6, period: 30, algorithm: "sha1" } : null;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== "totp") return null;
  const key = decodeBase32(url.searchParams.get("secret") ?? "");
  const digits = Number(url.searchParams.get("digits") ?? 6);
  const period = Number(url.searchParams.get("period") ?? 30);
  const algorithm = (url.searchParams.get("algorithm") ?? "SHA1").toLowerCase();
  if (
    !key ||
    !Number.isInteger(digits) ||
    digits < 6 ||
    digits > 10 ||
    !Number.isInteger(period) ||
    period < 1 ||
    (algorithm !== "sha1" && algorithm !== "sha256" && algorithm !== "sha512")
  ) {
    return null;
  }
  return { key, digits, period, algorithm };
}

/** RFC 6238 code at `now` (ms) and whole seconds until it changes. */
export function totpCode(
  params: TotpParams,
  now: number = Date.now(),
): { code: string; secondsLeft: number } {
  const seconds = Math.floor(now / 1000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(seconds / params.period)));
  const hmac = createHmac(params.algorithm, params.key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return {
    code: String(binary % 10 ** params.digits).padStart(params.digits, "0"),
    secondsLeft: params.period - (seconds % params.period),
  };
}
