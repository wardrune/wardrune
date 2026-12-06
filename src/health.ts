import type { VaultEntry } from "./types.js";

/** Passwords unchanged for longer than this are flagged as old. */
export const MAX_PASSWORD_AGE_DAYS = 365;
/** Below this estimate a password is flagged as weak. */
export const WEAK_PASSWORD_BITS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const CLASSES: [RegExp, number][] = [
  [/[a-z]/, 26],
  [/[A-Z]/, 26],
  [/[0-9]/, 10],
  [/[^a-zA-Z0-9]/, 33],
];

/**
 * Rough brute-force bits: length × log2(pool of character classes used).
 * ponytail: ignores dictionary words and repeats ("aaaa…", "Password1!");
 * swap in a pattern-aware estimator (zxcvbn-style) if that matters.
 */
export function passwordBits(password: string): number {
  const pool = CLASSES.reduce((sum, [re, size]) => (re.test(password) ? sum + size : sum), 0);
  return pool === 0 ? 0 : password.length * Math.log2(pool);
}

/** One flagged password entry. Names and reasons only — never the password. */
export type HealthIssue = {
  id: string;
  name: string;
  /** Names of the other entries sharing this exact password. */
  reusedWith: string[];
  weak: boolean;
  /** Days since the password last changed, when over the limit. */
  oldDays?: number;
};

/** Reused, weak and old password entries, in vault order. Compares passwords in memory only. */
export function passwordHealth(
  entries: VaultEntry[],
  now = Date.now(),
  maxAgeDays = MAX_PASSWORD_AGE_DAYS,
): HealthIssue[] {
  const logins = entries.filter(
    (entry): entry is Extract<VaultEntry, { type: "password" }> =>
      entry.type === "password" && entry.password !== "",
  );
  const byPassword = new Map<string, typeof logins>();
  for (const entry of logins) {
    byPassword.set(entry.password, [...(byPassword.get(entry.password) ?? []), entry]);
  }
  const issues: HealthIssue[] = [];
  for (const entry of logins) {
    const reusedWith = (byPassword.get(entry.password) ?? [])
      .filter((other) => other !== entry)
      .map((other) => other.name);
    const weak = passwordBits(entry.password) < WEAK_PASSWORD_BITS;
    const changed = Date.parse(entry.passwordChangedAt ?? entry.createdAt);
    const days = Number.isNaN(changed) ? 0 : Math.floor((now - changed) / DAY_MS);
    const old = days > maxAgeDays;
    if (reusedWith.length > 0 || weak || old) {
      issues.push({
        id: entry.id,
        name: entry.name,
        reusedWith,
        weak,
        ...(old ? { oldDays: days } : {}),
      });
    }
  }
  return issues;
}
