import { readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { VaultSession } from "./types.js";
import { InvalidMasterPasswordError, backupEntryCount, backupVault, getVaultDir } from "./vault.js";

/** Keep this many daily copies unless WARDRUNE_BACKUP_KEEP says otherwise. */
export const DEFAULT_BACKUP_KEEP = 7;

/** Only files matching this are ever written or pruned. */
const NAME = /^wardrune-auto-\d{4}-\d{2}-\d{2}\.json$/;

export type AutoBackupConfig = { dir: string; keep: number };

/** WARDRUNE_BACKUP_DIR turns auto-backup on; WARDRUNE_BACKUP_KEEP sets how many to keep. */
export function autoBackupConfig(env: NodeJS.ProcessEnv = process.env): AutoBackupConfig | null {
  const dir = env.WARDRUNE_BACKUP_DIR;
  if (!dir) return null;
  const keep = Number(env.WARDRUNE_BACKUP_KEEP);
  return { dir, keep: Number.isInteger(keep) && keep > 0 ? keep : DEFAULT_BACKUP_KEEP };
}

/**
 * Copy the saved (encrypted) vault file into `dir` once per UTC day, then keep the newest `keep`.
 * Never creates `dir`: an unplugged drive means skip. Returns a short status on failure, else null.
 */
export async function runAutoBackup(
  config: AutoBackupConfig,
  now = new Date(),
): Promise<string | null> {
  try {
    if (!(await stat(config.dir)).isDirectory()) return "Auto-backup skipped: folder not found";
  } catch {
    return "Auto-backup skipped: folder not found";
  }
  try {
    const name = `wardrune-auto-${now.toISOString().slice(0, 10)}.json`;
    const files = (await readdir(config.dir)).filter((file) => NAME.test(file));
    if (!files.includes(name)) {
      await backupVault(path.join(config.dir, name));
      files.push(name);
    }
    // Dated names sort chronologically.
    for (const old of files.sort().slice(0, -config.keep)) {
      await unlink(path.join(config.dir, old));
    }
    return null;
  } catch {
    return "Auto-backup failed: could not write folder";
  }
}

const VERIFIED_FILE = "backup-verified";
const STALE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Once per UTC day, open the newest auto-backup with the session's key and compare its entry
 * count with the vault. A pass is stamped in `backup-verified` next to the vault (a timestamp,
 * nothing secret). Returns a warning when this check failed or none passed in 30 days, else null.
 * Never throws.
 */
export async function verifyAutoBackup(
  config: AutoBackupConfig,
  session: VaultSession,
  now = new Date(),
): Promise<string | null> {
  const stamp = path.join(getVaultDir(), VERIFIED_FILE);
  const last = (await readFile(stamp, "utf8").catch(() => "")).trim();
  if (last.slice(0, 10) === now.toISOString().slice(0, 10)) return null;

  let failure: string | null = null;
  const files = (await readdir(config.dir).catch(() => [])).filter((file) => NAME.test(file));
  const newest = files.sort().at(-1);
  if (newest) {
    try {
      const count = await backupEntryCount(path.join(config.dir, newest), session);
      if (count === session.payload.entries.length) {
        await writeFile(stamp, `${now.toISOString()}\n`, { mode: 0o600 }).catch(() => {});
        return null;
      }
      failure = "Backup check failed: newest backup is out of date";
    } catch (err) {
      failure =
        err instanceof InvalidMasterPasswordError
          ? "Backup check failed: newest backup needs an old password"
          : "Backup check failed: newest backup is damaged";
    }
  }
  // ponytail: no stamp yet means never checked; the folder notice covers that, so no 30-day warning.
  const lastMs = Date.parse(last);
  if (!failure && lastMs && now.getTime() - lastMs >= STALE_MS) {
    failure = "No backup verified in 30 days";
  }
  return failure;
}
