# Roadmap

Setup, unlock, typed entries, edit/delete on Home, clipboard copy, and encrypted backup/restore already work. Envelope stays AES-256-GCM + scrypt.

## Now

- [x] Search/filter the home list — ↑↓ through an unfiltered, overflow-clipped list does not scale past a handful of entries.
- [x] Mask secrets on detail until reveal — copy already works; password, key, and note body still print in full when an entry is opened.

## Next

- [ ] Generate a password on add/edit — reuse `AddEntry` so new logins do not require inventing secrets by hand.
- [ ] Clear the clipboard after copy — the secret otherwise sits in the paste buffer until something else overwrites it.
- [ ] Restore from the TUI — backup already has a screen; recover-from-file today is CLI-only (`wardrune restore`).
- [x] Page or scroll the home list — `Frame` clips overflow, so long vaults hide entries even after search.
- [ ] Change the master password — re-seal with the same envelope; there is no path today without recreating the vault.
- [x] Lock back to Unlock without quitting — `q` only exits; a shared terminal needs a lock that drops the session.

## Later

- [x] CI: lint + typecheck + test — Biome, `tsc --noEmit`, Vitest on PR/push to `main`.
- [ ] Auto-lock after idle — an unlocked TUI still holds the session until quit.
- [ ] TOTP on password entries — 2FA secrets are outside the current field set.
- [ ] Tags or folders — three entry types exist; there is no grouping once search is not enough.
- [ ] Import from other managers — filling a real vault still means typing entries one by one.
- [ ] Short README — there is no user-facing usage doc outside `AGENTS.md`.

## Won't do

- Full TUI end-to-end suite — vault crypto/persistence tests already cover the main risk; an Ink/PTY harness is brittle relative to app size. Revisit when interactive flows multiply (search, lock, restore-from-TUI).
