/** Default idle lock: 5 minutes. Override with WARDRUNE_IDLE_LOCK_MS. */
export const DEFAULT_IDLE_LOCK_MS = 300_000;
/** Longest allowed idle lock: 1 hour. Larger values are capped (and setTimeout overflows past ~24.8 days). */
export const MAX_IDLE_LOCK_MS = 3_600_000;

/** Resolve idle lock timeout from env; invalid or non-positive values use the default, large ones cap at 1 h. */
export function idleLockMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.WARDRUNE_IDLE_LOCK_MS;
  if (raw === undefined || raw === "") {
    return DEFAULT_IDLE_LOCK_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_IDLE_LOCK_MS;
  }
  return Math.min(parsed, MAX_IDLE_LOCK_MS);
}
