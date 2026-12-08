---
title: Backup and restore
description: Encrypted backups by hand or automatically, restoring, and the emergency kit.
---

Backups are encrypted exactly like the live vault, and the master password is not stored in them. Restoring one needs the master password (and second factor) that was current when it was made.

## By hand

In the TUI, press Tab to focus **Vault** and choose **Create encrypted backup**. From the shell:

```bash
wardrune backup ~/backups/vault.json
```

## Automatic backups

Set `WARDRUNE_BACKUP_DIR` to a folder, for example a USB drive:

```bash
export WARDRUNE_BACKUP_DIR=/Volumes/USB/wardrune
```

After a save, at most once a day, Wardrune copies the encrypted vault there as `wardrune-auto-YYYY-MM-DD.json` (mode 0600) and keeps the newest `WARDRUNE_BACKUP_KEEP` copies (default 7). Other files in the folder are never touched. If the folder is missing, the save still succeeds and the home screen shows "Auto-backup skipped".

Once a day Wardrune also opens the newest copy with the current key and checks it holds as many entries as the vault. If that check fails, or none has passed in 30 days, the home screen says so. No network is involved.

## Restore

Choose **Restore encrypted backup** from the **Vault** menu, press `Ctrl+R` on the unlock screen, or run:

```bash
wardrune restore ~/backups/vault.json
```

`--force` replaces an existing vault.

## Emergency kit

```bash
wardrune kit > kit.txt
```

Prints a recovery sheet for family or estate use: where the vault and automatic backups live, how to restore, and a blank line to hand-write the master password. It reads no secrets and makes no network calls.

### Recovery shares

```bash
wardrune kit --shares 2/3 > shares.txt
```

Splits the master password into N shares (here 3) so that any K of them (here 2) rebuild it. Fewer than K reveal nothing about it, not even its length (up to 30 characters; longer passwords show which 32-byte block size they fall in). It's for estate planning or break-glass access, with no server involved. Wardrune asks for the master password, checks it opens the vault, and prints one sheet per share: the share number, K and N, the vault fingerprint, a checksum, the share as text and as a QR code. Print the sheets, then delete `shares.txt` (or skip the file and pipe straight to `lpr`). Give each share to a different person or place.

To use them, run this on the computer with the vault:

```bash
wardrune recover
```

Enter K shares one at a time, typed (spaces don't matter, and Wardrune keeps asking until the whole share is in, so you can type it line by line as printed) or pasted from a QR scan. Input is hidden. A mistyped share fails its checksum, and a share from another vault or another set is refused. Once the shares open the vault, Wardrune asks for a new master password. It never shows the old one.

Shares are tied to the master password. Changing it, including through `wardrune recover`, retires every old share: print a new set. If the vault also needs a [YubiKey or keyfile](second-factor.md), the sheets say so. Shares alone won't open it. For a keyfile vault, set `WARDRUNE_KEYFILE` before `wardrune recover`. It checks this before asking for shares.
