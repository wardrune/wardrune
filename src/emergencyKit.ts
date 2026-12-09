import path from "node:path";
import qrcode from "qrcode-generator";
import { parseShare } from "./shamir.js";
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

/** QR as half-block text, dark modules as ink, so it scans once printed on white paper. */
export function qrText(data: string): string {
  const qr = qrcode(0, "M");
  qr.addData(data);
  qr.make();
  const size = qr.getModuleCount();
  const dark = (row: number, col: number) =>
    row >= 0 && row < size && col >= 0 && col < size && qr.isDark(row, col);
  const lines: string[] = [];
  // Quiet zone of 2 modules each side (spaces print as white paper).
  for (let row = -2; row < size + 2; row += 2) {
    let line = "  ";
    for (let col = -2; col < size + 2; col++) {
      const top = dark(row, col);
      const bottom = dark(row + 1, col);
      line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
    }
    lines.push(line.trimEnd());
  }
  return lines.join("\n");
}

/** One sheet per share (TIM-187). Printed only to stdout, never written by Wardrune. */
export function shareSheets(
  shares: readonly string[],
  options: { factors: readonly string[]; now?: Date },
): string {
  const rule = "-".repeat(60);
  const now = (options.now ?? new Date()).toISOString().slice(0, 10);
  return shares
    .map((text) => {
      const { k, n, x, vault, checksum } = parseShare(text);
      const groups = text.match(/.{1,40}/g)?.join("\n  ") ?? text;
      return [
        `WARDRUNE RECOVERY SHARE ${x} OF ${n}`,
        rule,
        `Any ${k} of the ${n} shares rebuild the master password. Fewer reveal nothing.`,
        `Vault fingerprint: ${vault}    Checksum: ${checksum}    Printed: ${now}`,
        ...(options.factors.length
          ? [
              `This vault also needs its ${options.factors.join(" and ")}: shares alone won't open it.`,
            ]
          : []),
        "",
        "SHARE (type it line by line, spaces are ignored, or scan the code)",
        `  ${groups}`,
        "",
        qrText(text),
        "",
        `TO RECOVER: bring any ${k} shares to the computer with the vault, run`,
        "  wardrune recover",
        "enter each share, then choose a new master password.",
        "Give each share to a different person or place.",
        rule,
        "",
      ].join("\n");
    })
    .join("\f\n");
}
