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
