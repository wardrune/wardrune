import path from "node:path";
import { autoBackupConfig } from "./autoBackup.js";
import { getVaultPath } from "./vault.js";

/**
 * Plain-text recovery sheet to print and store with estate papers.
 * Paths and steps only: never reads the vault, never touches the network.
 */
export function emergencyKit(env: NodeJS.ProcessEnv = process.env, now = new Date()): string {
  const vault = getVaultPath();
  const backup = autoBackupConfig(env);
  const rule = "-".repeat(60);
  return [
    "WARDRUNE EMERGENCY KIT",
    rule,
    `Printed: ${now.toISOString().slice(0, 10)}`,
    "Keep this sheet somewhere safe (a safe, a sealed envelope with a",
    "lawyer). Anyone holding it and the master password can open the vault.",
    "",
    "WHERE THE VAULT LIVES",
    `  Vault file:     ${vault}`,
    `  Vault folder:   ${path.dirname(vault)}`,
    backup
      ? `  Auto-backups:   ${backup.dir} (newest ${backup.keep}, wardrune-auto-YYYY-MM-DD.json)`
      : "  Auto-backups:   not set up",
    "  Other copies:   ____________________________________________",
    "                  ____________________________________________",
    "",
    "The vault and every backup are encrypted. They are useless without",
    "the master password below.",
    "",
    "MASTER PASSWORD (write by hand, never type into a computer to print)",
    "",
    "  ____________________________________________________________",
    "",
    "HOW TO RESTORE",
    "  1. Install Node.js 22 or newer, then install Wardrune.",
    "  2. Copy the vault file or the newest backup onto the computer.",
    "  3. Run:  wardrune restore <path-to-copy>",
    "     (add --force to replace a vault that is already there)",
    "  4. Run:  wardrune",
    "  5. Enter the master password above to unlock.",
    rule,
    "",
  ].join("\n");
}
