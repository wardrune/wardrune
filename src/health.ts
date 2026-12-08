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

/** Below this estimate a password rates "okay" rather than "great". */
export const GREAT_PASSWORD_BITS = 90;

export type PasswordRating = "bad" | "okay" | "great";

/** Three-step strength label for the colored dot; "bad" is the same cut as the health check's weak. */
export function passwordRating(password: string): PasswordRating {
  const bits = passwordBits(password);
  return bits < WEAK_PASSWORD_BITS ? "bad" : bits < GREAT_PASSWORD_BITS ? "okay" : "great";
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
  /** API keys (TIM-182): the expiry date, when it has passed. */
  expiredOn?: string;
};

/** API keys expiring within this many days get the home screen warning. */
export const EXPIRY_WARNING_DAYS = 14;

/** A real `YYYY-MM-DD` date, or null. */
export function parseExpiry(input: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day ? match[0] : null;
}

/** Whole local days from today until an API key's expiry date (negative once passed), or null without one. */
export function daysUntilExpiry(entry: VaultEntry, now = Date.now()): number | null {
  if (entry.type !== "apiKey" || !entry.expiresAt) return null;
  const [year, month, day] = entry.expiresAt.split("-").map(Number);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  // Round: a DST change makes the gap between two midnights 23 or 25 hours.
  return Math.round((new Date(year, month - 1, day).getTime() - today.getTime()) / DAY_MS);
}

/** Expired after its last day: an entry expiring today still works today. */
export function isExpired(entry: VaultEntry, now = Date.now()): boolean {
  return (daysUntilExpiry(entry, now) ?? 0) < 0;
}

/** One line naming API keys that are expired or expire soon, or null when none do. Names and dates only. */
export function expiryWarning(entries: VaultEntry[], now = Date.now()): string | null {
  const soon = entries.flatMap((entry) => {
    const days = daysUntilExpiry(entry, now);
    if (days === null || days > EXPIRY_WARNING_DAYS) return [];
    const when =
      days < 0
        ? "expired"
        : days === 0
          ? "expires today"
          : `expires in ${days} day${days === 1 ? "" : "s"}`;
    return [`${entry.name} ${when}`];
  });
  return soon.length > 0 ? `API key ${soon.join(", ")}` : null;
}

/** Expired, or expiring within `EXPIRY_WARNING_DAYS`. */
export function expiresSoon(entry: VaultEntry, now = Date.now()): boolean {
  const days = daysUntilExpiry(entry, now);
  return days !== null && days <= EXPIRY_WARNING_DAYS;
}

/**
 * Reused, weak and old password entries, then expired API keys (TIM-182), in vault order.
 * Compares passwords in memory only.
 */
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
    const weak = passwordRating(entry.password) === "bad";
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
  for (const entry of entries) {
    if (entry.type === "apiKey" && entry.expiresAt && isExpired(entry, now)) {
      issues.push({
        id: entry.id,
        name: entry.name,
        reusedWith: [],
        weak: false,
        expiredOn: entry.expiresAt,
      });
    }
  }
  return issues;
}
