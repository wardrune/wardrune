import crypto from "node:crypto";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*()-_=+[]{}|;:,.<>?";
const ALL = LOWER + UPPER + DIGITS + SYMBOLS;

/** Default length for generated login passwords. */
export const DEFAULT_PASSWORD_LENGTH = 20;

function randomIndex(maxExclusive: number): number {
  // Rejection sampling avoids modulo bias for small alphabets.
  const limit = 256 - (256 % maxExclusive);
  let byte: number;
  do {
    byte = crypto.randomBytes(1)[0];
  } while (byte >= limit);
  return byte % maxExclusive;
}

function pick(alphabet: string): string {
  return alphabet[randomIndex(alphabet.length)];
}

function shuffle(chars: string[]): void {
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
}

/**
 * Cryptographically random password with mixed character classes.
 * Length must be at least 4 so each class can appear once.
 */
export function generatePassword(length = DEFAULT_PASSWORD_LENGTH): string {
  if (!Number.isInteger(length) || length < 4) {
    throw new RangeError("password length must be an integer >= 4");
  }

  const chars: string[] = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  for (let i = chars.length; i < length; i += 1) {
    chars.push(pick(ALL));
  }
  shuffle(chars);
  return chars.join("");
}
