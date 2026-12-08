/**
 * Hidden second vault. On the entry list, a key sequence opens a passphrase
 * prompt (disguised as Unlock) for an inner vault sealed inside vault.json under
 * its own passphrase (`VaultPayload.secret`). The UI, docs and plaintext export
 * never mention it on purpose: this comment is the only description.
 *
 * The sequence defaults to ↑ ↑ ↓ ↓ ← → ← → b a. Inside the inner vault the user
 * can record their own (`VaultPayload.sequence`, offered while still on the
 * default, which is public in the source; skipping the offer stores the default
 * so it is not offered again). Typing the inner passphrase into the
 * "current" field of Change master password also opens it, so a forgotten
 * sequence never locks anyone out.
 *
 * Accidental triggers: every sequence starts with arrows including ← or → (which
 * do nothing on the list), any wrong key resets, and letters are only swallowed
 * once all the leading arrows have matched.
 */
export const DEFAULT_SEQUENCE: readonly string[] = [
  "up",
  "up",
  "down",
  "down",
  "left",
  "right",
  "left",
  "right",
  "b",
  "a",
];

const ARROW_KEYS = new Set(["up", "down", "left", "right"]);
const SYMBOL: Record<string, string> = { up: "↑", down: "↓", left: "←", right: "→" };

export const MIN_ARROWS = 6;
export const MAX_LETTERS = 4;

/** Leading arrows; past this many matched keys the list ignores letters. */
export function arrowsOf(sequence: readonly string[]): number {
  const index = sequence.findIndex((key) => !ARROW_KEYS.has(key));
  return index === -1 ? sequence.length : index;
}

/** Why `keys` can't be a sequence, or null when it can. */
export function sequenceProblem(keys: readonly string[]): string | null {
  const arrows = arrowsOf(keys);
  const letters = keys.slice(arrows);
  if (arrows < MIN_ARROWS) return `Start with at least ${MIN_ARROWS} arrow keys`;
  if (!keys.slice(0, arrows).some((key) => key === "left" || key === "right")) {
    return "Use ← or → at least once";
  }
  if (!letters.every((key) => /^[a-z]$/.test(key))) return "Letters go after the arrows";
  if (letters.length > MAX_LETTERS) return `At most ${MAX_LETTERS} letters`;
  if (keys.join(" ") === DEFAULT_SEQUENCE.join(" "))
    return "Choose one other than the built-in sequence";
  return null;
}

/** `keys` when they form a valid sequence (or the stored default), otherwise undefined. */
export function parseSequence(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || !raw.every((key) => typeof key === "string")) return undefined;
  const isDefault = raw.join(" ") === DEFAULT_SEQUENCE.join(" ");
  return isDefault || sequenceProblem(raw) === null ? [...raw] : undefined;
}

/** ↑ ↑ ↓ ↓ … for showing a sequence back. */
export function formatSequence(keys: readonly string[]): string {
  return keys.map((key) => SYMBOL[key] ?? key).join(" ");
}

/** Longest suffix of `history` that is a prefix of the sequence. */
function progressOf(history: string[], sequence: readonly string[]): number {
  for (let length = Math.min(history.length, sequence.length); length > 0; length--) {
    const tail = history.slice(-length);
    if (tail.every((key, index) => key === sequence[index])) return length;
  }
  return 0;
}

/** Feed one key; `progress === sequence.length` means the sequence just completed. */
export function advance(
  history: string[],
  key: string,
  sequence: readonly string[] = DEFAULT_SEQUENCE,
): { history: string[]; progress: number } {
  const next = [...history, key].slice(-sequence.length);
  const progress = progressOf(next, sequence);
  return { history: progress === sequence.length ? [] : next, progress };
}

/** Name an Ink keypress the way sequences do. */
export function keyName(
  input: string,
  key: { upArrow: boolean; downArrow: boolean; leftArrow: boolean; rightArrow: boolean },
): string {
  if (key.upArrow) return "up";
  if (key.downArrow) return "down";
  if (key.leftArrow) return "left";
  if (key.rightArrow) return "right";
  return input;
}
