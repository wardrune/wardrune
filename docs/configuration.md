---
title: Configuration
description: Vault location, auto-lock and every environment variable Wardrune reads.
---

Wardrune has no config file. Everything is an environment variable.

## Environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `WARDRUNE_HOME` | `~/.wardrune` | Folder holding `vault.json`, the instance lock and the browser fill socket |
| `WARDRUNE_IDLE_LOCK_MS` | `300000` (5 min) | Lock after this many milliseconds without a keypress, click or scroll. Capped at 1 hour |
| `WARDRUNE_BACKUP_DIR` | unset (off) | Folder for [automatic backups](backup.md#automatic-backups) |
| `WARDRUNE_BACKUP_KEEP` | `7` | How many automatic backups to keep |
| `WARDRUNE_KEYFILE` | unset | Prefills the keyfile path on unlock; used by CLI commands. See [second factor](second-factor.md) |

## Vault location

The vault is `$WARDRUNE_HOME/vault.json`, or `~/.wardrune/vault.json` when `WARDRUNE_HOME` is unset.

Only one Wardrune process can open a vault at a time. It holds `wardrune.lock` next to `vault.json`; a lock left by a crashed process is reclaimed.

## Locking

The vault locks itself after 5 minutes idle (`WARDRUNE_IDLE_LOCK_MS`). A revealed secret hides itself again after 30 seconds, and a copied secret is cleared from the clipboard after 30 seconds, or right away when you lock or quit. Press `l` to lock without quitting.

## Keep secrets out of crash dumps

An unlocked vault's key and entries live in memory. Turn core dumps off for the shell that runs Wardrune so a crash can't write them to disk:

```bash
ulimit -c 0
```

Add that line to `~/.zshrc` (or `~/.bashrc`) to make it stick. macOS keeps core dumps off by default; many Linux distributions do too, but check `ulimit -c`.
