/**
 * Hidden second vault. On the entry list, ↑ ↑ ↓ ↓ ← → ← → b a opens a passphrase
 * prompt (disguised as Unlock) for an inner vault sealed inside vault.json under
 * its own passphrase (`VaultPayload.secret`). The UI, docs and plaintext export
 * never mention it on purpose: this comment is the only description.
 *
 * Accidental triggers: ← and → do nothing on the list, any wrong key resets, and
 * `b`/`a` are only swallowed right after the eight arrows.
 */
const SEQUENCE = ["up", "up", "down", "down", "left", "right", "left", "right", "b", "a"];

/** Keys matched before `b` and `a`; past this point the list ignores them. */
export const ARROWS = 8;
export const SEQUENCE_LENGTH = SEQUENCE.length;

/** Longest suffix of `history` that is a prefix of the sequence. */
function progressOf(history: string[]): number {
  for (let length = Math.min(history.length, SEQUENCE.length); length > 0; length--) {
    const tail = history.slice(-length);
    if (tail.every((key, index) => key === SEQUENCE[index])) return length;
  }
  return 0;
}

/** Feed one key; `progress === SEQUENCE_LENGTH` means the sequence just completed. */
export function advance(history: string[], key: string): { history: string[]; progress: number } {
  const next = [...history, key].slice(-SEQUENCE.length);
  const progress = progressOf(next);
  return { history: progress === SEQUENCE.length ? [] : next, progress };
}

/** Name an Ink keypress the way `SEQUENCE` does. */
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
