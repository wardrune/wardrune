import crypto from "node:crypto";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*()-_=+[]{}|;:,.<>?";

/** Default length for generated login passwords. */
export const DEFAULT_PASSWORD_LENGTH = 20;

export const MIN_PASSWORD_LENGTH = 4;

/** New master passwords only; Unlock still opens vaults sealed with shorter ones. */
export const MIN_MASTER_PASSWORD_LENGTH = 12;
export const MASTER_PASSWORD_TOO_SHORT = `Master password must be at least ${MIN_MASTER_PASSWORD_LENGTH} characters`;
export const MAX_PASSWORD_LENGTH = 64;

export const PASSWORD_LENGTHS = [12, 16, 20, 24, 32, 48, 64] as const;

export const PASSWORD_CHARSETS = ["all", "alnum", "letters", "digits"] as const;
export type PasswordCharset = (typeof PASSWORD_CHARSETS)[number];

export const DEFAULT_PASSWORD_CHARSET: PasswordCharset = "all";

const CHARSET_CLASSES: Record<PasswordCharset, readonly string[]> = {
  all: [LOWER, UPPER, DIGITS, SYMBOLS],
  alnum: [LOWER, UPPER, DIGITS],
  letters: [LOWER, UPPER],
  digits: [DIGITS],
};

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

function charsetClasses(charset: PasswordCharset): readonly string[] {
  if (!(charset in CHARSET_CLASSES)) {
    throw new RangeError("unknown password charset");
  }
  return CHARSET_CLASSES[charset];
}

export function cyclePasswordLength(current: number, direction: 1 | -1): number {
  const lengths: readonly number[] = PASSWORD_LENGTHS;
  const found = lengths.indexOf(current);
  const index = found === -1 ? lengths.indexOf(DEFAULT_PASSWORD_LENGTH) : found;
  return lengths[(index + direction + lengths.length) % lengths.length];
}

export function cyclePasswordCharset(current: PasswordCharset, direction: 1 | -1): PasswordCharset {
  const found = PASSWORD_CHARSETS.indexOf(current);
  const index = found === -1 ? 0 : found;
  const count = PASSWORD_CHARSETS.length;
  return PASSWORD_CHARSETS[(index + direction + count) % count];
}

/**
 * Cryptographically random password from the selected charset.
 * Length must be at least 4 and at most 64.
 * Each selected character class appears at least once when length allows.
 */
export function generatePassword(
  length = DEFAULT_PASSWORD_LENGTH,
  charset: PasswordCharset = DEFAULT_PASSWORD_CHARSET,
): string {
  if (!Number.isInteger(length) || length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
    throw new RangeError(
      `password length must be an integer ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH}`,
    );
  }

  const classes = charsetClasses(charset);
  const alphabet = classes.join("");
  const chars: string[] = classes.map((cls) => pick(cls));
  for (let i = chars.length; i < length; i += 1) {
    chars.push(pick(alphabet));
  }
  shuffle(chars);
  return chars.join("");
}
