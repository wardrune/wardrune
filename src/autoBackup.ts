import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { backupVault } from "./vault.js";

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
