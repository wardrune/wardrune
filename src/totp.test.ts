import { describe, expect, it } from "vitest";
import { decodeBase32, parseTotp as parseOrNull, totpCode } from "./totp.js";

const parseTotp = (input: string) => {
  const params = parseOrNull(input);
  if (!params) throw new Error(`unparsed: ${input}`);
  return params;
};

// RFC 6238 Appendix B seeds, as base32.
const b32 = (ascii: string) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const byte of Buffer.from(ascii)) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? [])
    .map((chunk) => alphabet[parseInt(chunk.padEnd(5, "0"), 2)])
    .join("");
};
const SEED = {
  SHA1: b32("12345678901234567890"),
  SHA256: b32("12345678901234567890123456789012"),
  SHA512: b32("1234567890123456789012345678901234567890123456789012345678901234"),
};
const VECTORS: [number, string, string][] = [
  [59, "94287082", "SHA1"],
  [59, "46119246", "SHA256"],
  [59, "90693936", "SHA512"],
  [1111111109, "07081804", "SHA1"],
  [1111111109, "68084774", "SHA256"],
  [1111111109, "25091201", "SHA512"],
  [1111111111, "14050471", "SHA1"],
  [1234567890, "89005924", "SHA1"],
  [2000000000, "69279037", "SHA1"],
  [20000000000, "65353130", "SHA1"],
  [20000000000, "77737706", "SHA256"],
  [20000000000, "47863826", "SHA512"],
];

describe("totp", () => {
  it.each(VECTORS)("matches RFC 6238 at T=%i (%s %s)", (time, code, algorithm) => {
    const seed = SEED[algorithm as keyof typeof SEED];
    const params = parseTotp(`otpauth://totp/x?secret=${seed}&digits=8&algorithm=${algorithm}`);
    expect(totpCode(params, time * 1000).code).toBe(code);
  });

  it("defaults a bare secret to SHA-1, 30s, 6 digits", () => {
    const params = parseTotp(SEED.SHA1.toLowerCase().replace(/(.{4})/g, "$1 "));
    expect(totpCode(params, 59_000)).toEqual({ code: "287082", secondsLeft: 1 });
  });

  it("honours the URI period", () => {
    const params = parseTotp(`otpauth://totp/Acme:me?secret=${SEED.SHA1}&period=60&issuer=Acme`);
    expect(totpCode(params, 1_000).secondsLeft).toBe(59);
  });

  it("rejects bad input", () => {
    for (const bad of [
      "",
      "not base32!",
      "otpauth://hotp/x?secret=GEZDGNBV",
      "otpauth://totp/x",
      "otpauth://totp/x?secret=GEZDGNBV&algorithm=MD5",
      "otpauth://totp/x?secret=GEZDGNBV&digits=4",
      "otpauth://totp/x?secret=GEZDGNBV&period=0",
    ]) {
      expect(parseOrNull(bad), bad).toBeNull();
    }
    expect(decodeBase32("GEZDGNBV")?.toString()).toBe("12345");
  });
});
