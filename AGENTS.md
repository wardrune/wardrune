# Wardrune

Local encrypted password manager TUI (Ink + React). Node 22+. ESM (`"type": "module"`), so local imports use `.js` extensions.

## Commands

- `npm test` — Vitest
- `npm run lint` — Biome check (lint + format)
- `npm run lint:fix` — Biome check with writes
- `npm run typecheck` — `tsc --noEmit` including tests
- `npm run ci` — lint + typecheck + test (what GitHub Actions runs)
- `npm run build` — compile to `dist/`
- `npm run dev` — run the TUI
- `npm start` — run the compiled binary

Needs an interactive TTY. Vault file lives at `$WARDRUNE_HOME/vault.json`, or `~/.wardrune/vault.json` if unset. Tests should set `WARDRUNE_HOME` to a temp dir. Idle auto-lock defaults to 5 minutes; override with `WARDRUNE_IDLE_LOCK_MS`.

## Layout

- `src/vault.ts` — encrypt/decrypt, file I/O, entry mutations
- `src/session.ts` — drop the in-memory session (lock back to Unlock)
- `src/idleLock.ts` — idle timeout ms (`WARDRUNE_IDLE_LOCK_MS`)
- `src/types.ts` — vault and entry types
- `src/ui/` — Ink screens (`App` routes setup / unlock / home / add / backup / restore / change-master; edit and delete are Home modes)
- `src/vault.test.ts` — crypto and file persistence

## Conventions

- Persist only through `saveVault`. Never write plaintext secrets or log passwords, usernames, or master keys.
- Keep vault crypto in `src/vault.ts`. Envelope is AES-256-GCM + scrypt; do not change KDF/cipher params casually.
- Mutate entries with helpers (`addEntry`, `updateEntry`, `deleteEntry`). Preserve `id` and `createdAt` on edit.
- Reuse existing screens and form fields instead of adding parallel UI. Add/edit share `AddEntry`.
- Named vault errors (`InvalidMasterPasswordError`, `VaultCorruptError`, `EntryNotFoundError`) — follow that style for new vault failures.
- Keep the TUI small: keyboard shortcuts in the footer, mouse via `Clickable` where the existing screens already click.
