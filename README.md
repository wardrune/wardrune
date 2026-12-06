# Wardrune

Local encrypted password manager TUI (Ink + React). Vaults use AES-256-GCM with scrypt; secrets stay on disk only inside the sealed envelope.

## Requirements

- Node.js 22+

## Install & run

```bash
npm install
npm run build
npm start          # or: npm run dev
```

The binary is `wardrune` after build (`dist/index.js`). Needs an interactive TTY.

## Vault location

- `$WARDRUNE_HOME/vault.json` when set
- otherwise `~/.wardrune/vault.json`

Only one wardrune process can open a vault at a time (`wardrune.lock` next to `vault.json`; a lock left by a crashed process is reclaimed).

Idle auto-lock defaults to 5 minutes; override with `WARDRUNE_IDLE_LOCK_MS` (milliseconds).

## CLI

```bash
wardrune                      # open the TUI
wardrune backup [path]       # write an encrypted vault copy
wardrune restore [--force] <path>
wardrune export [--force] <path> # plaintext Wardrune JSON
wardrune import <path>          # unlock, preview, then confirm
```

Backup files are encrypted the same way as the live vault. The master password is not stored in the backup.

## Import entries

Choose **Import entries** from the **Vault** menu after unlocking the TUI, or run `wardrune import <path>` in an interactive terminal and enter the master password. Imports accept Wardrune plaintext exports (version 1) or UTF-8 CSV with `name,username,password,url,notes` headers, in any order. CSV supports quoted commas, escaped quotes, multiline fields, and a UTF-8 BOM.

Review the counts by type, skipped rows and reasons, and possible duplicates before confirming. Row numbers refer to CSV records (the header is row 1) or JSON entry positions (starting at 1). Duplicate detection compares the exact name and username, including earlier rows in the file; entries without usernames use an empty username. Duplicates are added too. The preview hides source values.

CSV rows need a name and either a password or notes. Rows with passwords become password entries (including any notes); rows without passwords but with notes become notes. Other rows are skipped. Wardrune exports keep all four entry types, tags, and pins. Imported entries receive new IDs and creation times. Existing entries remain unchanged, and the entire import is saved atomically in one write. Canceling or a failed import leaves the vault unchanged. Keep plaintext source files private.

## In the TUI

After setup or unlock: browse, search, and pin entries (pinned rows stay at the top of the home list), add/edit/delete, copy secrets (clipboard clears after 30s, or right away when you lock or quit), generate passwords on add/edit (length and charset), see a red/yellow/green strength dot on passwords, run a **Health check** from the **Vault** menu (reused, weak, or unchanged for over a year; names only, checked offline), backup, change the master password, or lock without quitting.

On macOS, open a password entry and press `s` to send it to Wardrune on iPhone. Enter the iPhone’s receive code, then scan one QR. The transfer uses local Wi-Fi without internet. See the [iPhone setup and transfer guide](docs/iphone.md).

See [docs/roadmap.md](docs/roadmap.md) for what’s next.
