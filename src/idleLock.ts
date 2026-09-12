/** Default idle lock: 5 minutes. Override with WARDRUNE_IDLE_LOCK_MS. */
export const DEFAULT_IDLE_LOCK_MS = 300_000;

/** Resolve idle lock timeout from env; invalid or non-positive values use the default. */
export function idleLockMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.WARDRUNE_IDLE_LOCK_MS;
  if (raw === undefined || raw === "") {
    return DEFAULT_IDLE_LOCK_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_IDLE_LOCK_MS;
  }
  return parsed;
}
