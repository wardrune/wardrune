---
title: Roadmap
description: What Wardrune does today and what comes next.
---

Setup, unlock, typed entries, edit/delete on Home, search, scroll, masked secrets, clipboard copy (auto-clear), password generate, lock, idle auto-lock, change master password, CI, encrypted backup/restore (CLI), and a short README already work. Envelope stays AES-256-GCM + scrypt.

## Now

- [x] Search/filter the home list — ↑↓ through an unfiltered, overflow-clipped list does not scale past a handful of entries.
- [x] Mask secrets on detail until reveal — copy already works; password, key, and note body still print in full when an entry is opened.
- [ ] Restore from the TUI — backup already has a screen; recover-from-file today is CLI-only (`wardrune restore`).

## Next

- [x] Generate a password on add/edit — reuse `AddEntry` so new logins do not require inventing secrets by hand.
- [x] Clear the clipboard after copy — the secret otherwise sits in the paste buffer until something else overwrites it.
- [x] Restore from the TUI — backup already has a screen; recover-from-file today is CLI-only (`wardrune restore`).
- [x] Page or scroll the home list — `Frame` clips overflow, so long vaults hide entries even after search.
- [x] Change the master password — re-seal with the same envelope; there is no path today without recreating the vault.
- [x] Lock back to Unlock without quitting — `q` only exits; a shared terminal needs a lock that drops the session.
- [x] Password generation options — length and charset on add/edit; today generate uses fixed defaults.
- [ ] Export entries — encrypted or plain export for migration without one-by-one retyping.
- [x] Favorite / pin entries — keep important rows at the top of the home list once search alone is not enough.

## Later

- [x] CI: lint + typecheck + test — Biome, `tsc --noEmit`, Vitest on PR/push to `main`.
- [x] Auto-lock after idle — an unlocked TUI still holds the session until quit.
- [x] Short README — user-facing usage at repo root (`README.md`); contributor notes stay in `AGENTS.md`.
- [x] TOTP on password entries (TIM-46).
- [x] Password health check — reused, weak, and old passwords from the Vault menu, offline (TIM-129).
- [x] Browser fill — a local-only extension fills logins from the running TUI over native messaging, approved in the terminal (TIM-131).
- [ ] Tags or folders — three entry types exist; there is no grouping once search is not enough.
- [x] Import from files — Wardrune JSON and generic CSV, with preview in the TUI and CLI. Manager-specific formats can follow.

## Won't do

- Full TUI end-to-end suite — vault crypto/persistence tests already cover the main risk; an Ink/PTY harness is brittle relative to app size. Revisit when interactive flows multiply (restore-from-TUI, export).
