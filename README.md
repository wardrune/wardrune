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
```

Backup files are encrypted the same way as the live vault. The master password is not stored in the backup.

## In the TUI

After setup or unlock: browse, search, and pin entries (pinned rows stay at the top of the home list), add/edit/delete, copy secrets (clipboard clears after 30s, or right away when you lock or quit), generate passwords on add/edit (length and charset), backup, change the master password, or lock without quitting.

On macOS, open a password entry and press `s` to send it to Wardrune on iPhone. Enter the iPhone’s receive code, then scan one QR. The transfer uses local Wi-Fi without internet. See the [iPhone setup and transfer guide](docs/iphone.md).

See [docs/roadmap.md](docs/roadmap.md) for what’s next.
