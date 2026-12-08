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

### Linux (Hyprland and other Wayland or X11 desktops)

Copying needs a clipboard tool: `wl-clipboard` on Wayland (2.3+ so copied secrets are marked sensitive and kept out of clipboard history), or `xclip`/`xsel` on X11. On Arch:

```bash
sudo pacman -S --needed nodejs npm wl-clipboard
```

Bookmarks open in a private window in Chrome, Chromium or Brave, else in your default browser (`xdg-open`). [Browser fill](#browser-fill) works in the same three browsers. To launch Wardrune from a key on Hyprland, add a line like this to `~/.config/hypr/bindings.conf`:

```
bind = SUPER SHIFT, P, exec, uwsm app -- $terminal -e wardrune
```

Sending entries to iPhone is macOS-only.

## Vault location

- `$WARDRUNE_HOME/vault.json` when set
- otherwise `~/.wardrune/vault.json`

Only one wardrune process can open a vault at a time (`wardrune.lock` next to `vault.json`; a lock left by a crashed process is reclaimed).

Idle auto-lock defaults to 5 minutes; override with `WARDRUNE_IDLE_LOCK_MS` (milliseconds, capped at 1 hour). A revealed secret hides itself again after 30 seconds.

Automatic backups: set `WARDRUNE_BACKUP_DIR` to a folder (for example a USB drive). After a save, at most once a day, Wardrune copies the encrypted vault there as `wardrune-auto-YYYY-MM-DD.json` (0600) and keeps the newest `WARDRUNE_BACKUP_KEEP` copies (default 7); other files in the folder are never touched. If the folder is missing, the save still succeeds and the home screen shows "Auto-backup skipped". Once a day Wardrune also opens the newest copy with the current key and checks it holds as many entries as the vault; if that check fails, or none has passed in 30 days, the home screen says so. Restore one with the Restore screen like any manual backup. No network.

Second unlock factor (optional): on Change master password, give a keyfile path (for example on a USB stick) and/or type `y` to also need a YubiKey (HMAC-SHA1 challenge-response, slot 2, via [`ykman`](https://developers.yubico.com/yubikey-manager/)). Both are mixed into key derivation, KeePassXC style, so the vault can't be opened without them. To go back to password only, type `none` for the keyfile and clear the YubiKey field. Unlock asks for the keyfile path; `WARDRUNE_KEYFILE` prefills it and is used by the CLI commands. Lose the keyfile or YubiKey and the vault is gone: keep a copy. Offline only.

## CLI

```bash
wardrune                      # open the TUI
wardrune backup [path]       # write an encrypted vault copy
wardrune restore [--force] <path>
wardrune export [--force] <path> # plaintext Wardrune JSON
wardrune agent-log --export <path> [--format json|csv] [--force] # Agent Broker audit log, no secrets
wardrune import <path>          # unlock, preview, then confirm
wardrune kit                    # print an emergency kit (no secrets)
wardrune browser install        # let the browser extension fill logins (see below)
wardrune browser uninstall      # remove the browser fill host
```

`wardrune kit` prints a recovery sheet for family or estate use: where the vault and auto-backups live, how to restore, and a blank line to hand-write the master password. It reads no secrets and makes no network calls; redirect it to a file (`wardrune kit > kit.txt`) to print.

Backup files are encrypted the same way as the live vault. The master password is not stored in the backup.

`import` and `export` prompt for the master password without echo. Scripts can pipe it as one line on stdin; don't pass it with `echo` on a command line, where it lands in shell history.

### Keep secrets out of crash dumps

An unlocked vault's key and entries live in memory. Turn core dumps off for the shell that runs Wardrune so a crash can't write them to disk:

```bash
ulimit -c 0
```

Add that line to `~/.zshrc` (or `~/.bashrc`) to make it stick. macOS keeps core dumps off by default; many Linux distributions do too, but check `ulimit -c`.

## Browser fill

Fill a login in Chrome, Chromium or Brave from the running, unlocked TUI (macOS and Linux). Local only: no server, no network, no clipboard.

```bash
npm run build
wardrune browser install
```

Then load the repo's `extension/` folder in `chrome://extensions` (Developer mode, **Load unpacked**) and restart Wardrune. On a login page, click the Wardrune toolbar button (or press Ctrl+Shift+L). Switch to the terminal, check the site and the entry, and press `y`. Every fill needs that keypress. The page must match the entry's URL exactly (same scheme, host and port; a leading `www.` is ignored), so subdomains and lookalike sites never match. A locked vault fills nothing.

The toolbar badge says why nothing was filled: `OFF` means Wardrune isn't running, `LOCK` locked, `NONE` no matching entry, `NO` denied, `BUSY` another request open, `TIME` no answer in 30 s, `FORM` no visible password field. Setup details and the security model: [docs/browser-fill.md](docs/browser-fill.md).

## Import entries

Choose **Import entries** from the **Vault** menu after unlocking the TUI, or run `wardrune import <path>` in an interactive terminal and enter the master password. The format is detected from the file content:

| Source | Export to use |
| --- | --- |
| Wardrune | Plaintext export (version 1) |
| Bitwarden | Unencrypted JSON, or CSV |
| 1Password | CSV, or 1PUX |
| KeePassXC / KeePass 2 | KeePassXC CSV, or KeePass 2 XML |
| Chrome, Edge, Firefox, Safari | Password CSV export |
| Anything else | UTF-8 CSV with `name,username,password,url,notes` headers, in any order |

CSV supports quoted commas, escaped quotes, multiline fields, and a UTF-8 BOM. Encrypted exports (Bitwarden encrypted JSON, `.kdbx`) can't be read; export unencrypted.

Review the counts by type, skipped rows and reasons, and possible duplicates before confirming. Row numbers refer to CSV records (the header is row 1) or item positions in JSON, XML and 1PUX files (starting at 1). Duplicate detection compares the exact name and username, including earlier rows in the file; entries without usernames use an empty username. Duplicates are added too. The preview hides source values.

Items need a name (browser exports without one use the site's host) and either a password or notes. Items with passwords become password entries (including any notes); items without passwords but with notes become notes. Folders, groups, collections, 1Password vaults and tags become tags; favorites are pinned. TOTP seeds go to the password's TOTP field when Wardrune can read them, otherwise into notes. Custom fields and extra URLs are added to notes. Cards, identities and other item types, KeePass recycle bin entries, KeePass history and 1Password attachments are skipped. Wardrune exports keep all four entry types, tags, and pins. Imported entries receive new IDs and creation times. Existing entries remain unchanged, and the entire import is saved atomically in one write. Canceling or a failed import leaves the vault unchanged. Keep plaintext source files private, and delete them once imported.

## In the TUI

After setup or unlock: browse, search, and pin entries (pinned rows stay at the top of the home list), add/edit/delete, copy secrets (clipboard clears after 30s, or right away when you lock or quit), approve browser fill requests, generate passwords on add/edit (length and charset), see a red/yellow/green strength dot on passwords, run a **Health check** from the **Vault** menu (reused, weak, or unchanged for over a year; names only, checked offline), backup, change the master password, or lock without quitting.

On macOS, open a password entry and press `s` to send it to Wardrune on iPhone. Enter the iPhone’s receive code, then scan one QR. The transfer uses local Wi-Fi without internet. See the [iPhone setup and transfer guide](docs/iphone.md).

Agent Broker: let an AI agent call an API with a token it never sees. See the [Agent Broker guide](docs/agent-broker.md).

See [docs/roadmap.md](docs/roadmap.md) for what’s next.

## License

Wardrune is open source under the [GNU AGPL v3.0](LICENSE). Contributions need a signed [CLA](CLA.md); see [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).
