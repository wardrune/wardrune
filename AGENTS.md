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
- Release: push a `v<version>` tag; `.github/workflows/release.yml` publishes to npm and signs `SHA256SUMS` (`release-signers`). Homebrew formula lives in `wardrune/homebrew-tap`. See CONTRIBUTING.md

Needs an interactive TTY. Vault file lives at `$WARDRUNE_HOME/vault.json`, or `~/.wardrune/vault.json` if unset. Tests should set `WARDRUNE_HOME` to a temp dir. Idle auto-lock defaults to 5 minutes; override with `WARDRUNE_IDLE_LOCK_MS`. Auto-backup: `WARDRUNE_BACKUP_DIR` (off when unset) and `WARDRUNE_BACKUP_KEEP` (default 7).

## Layout

- `src/vault.ts` — encrypt/decrypt, file I/O, entry mutations, named errors
- `src/vaultController.ts` — owns the unlocked session and every vault write (serialized); lock clears a pending copied secret
- `src/yubikey.ts` — YubiKey HMAC-SHA1 challenge-response via `ykman` (second factor; mixed into the key in `src/vault.ts`, envelope v3)
- `src/session.ts` — drop the in-memory session (lock back to Unlock)
- `src/secretSequence.ts` — hidden second vault; see the file. Keep it out of UI text, README and docs
- `src/instanceLock.ts` — `wardrune.lock` in the vault dir; one process per vault
- `src/cli.ts` — argv parsing (`node:util` `parseArgs`); `src/index.ts` runs CLI commands or the TUI
- `src/idleLock.ts` — idle timeout ms (`WARDRUNE_IDLE_LOCK_MS`)
- `src/autoBackup.ts` — daily copy of the encrypted vault file to `WARDRUNE_BACKUP_DIR`, pruned to `WARDRUNE_BACKUP_KEEP`; then, once a UTC day, `verifyAutoBackup` opens the newest copy with the session key (`backupEntryCount`) and compares entry counts, stamping `backup-verified` in the vault dir on a pass (TIM-174). Run by `VaultController` after each save, never fails the save
- `src/fillMatch.ts`, `src/fillSocket.ts`, `src/nativeHost.ts`, `extension/` — browser fill (TIM-131): exact-origin match, the TUI's Unix socket + `FillBroker` (user approves each fill in `ui/FillPrompt`), and the Chromium-family native messaging relay (Chrome, Chromium, Brave). See `docs/browser-fill.md`. Never widen what crosses the pipe beyond one approved username + password
- `src/agentBroker.ts`, `src/mcp.ts` — Agent Broker (TIM-157, on by default since TIM-173): `wardrune mcp` relays MCP tool calls to the TUI socket; the TUI fills `{{name}}` into headers, runs curl, redacts the reply. Only `agent`-tagged entries, one https origin each, optionally limited to methods and path patterns (`agentMethods`/`agentPaths`, TIM-177; unset = any). Reply fields listed in `agentReturns` (TIM-181) are redacted and kept in `VaultController` memory as `<entry>.<field>` credentials for 15 min (dropped on lock). `src/agentGate.ts` + `ui/AgentPrompt` approve each use or grant an in-memory lease (TIM-161); runs are logged in `VaultPayload.agentLog` (`ui/AgentActivity`), exported by `wardrune agent-log` (`exportAgentLog`). `wardrune agent import .env` (TIM-180, `dotenvKeys`/`dotenvImport` in `src/importers/import.ts`) makes `agent` API keys through the normal import preview; it never changes the file. `src/agentSetup.ts` backs `wardrune agent setup` (TIM-190): builds the `wardrune mcp` server config and registers it with Claude Code; paths only, never a secret. See `docs/agent-broker.md` and `docs/agent-broker-threat-model.md`. Never return or log a secret value
- `src/sshAgent.ts` — SSH agent (TIM-179): `ssh-agent.sock` (0600) in the vault dir serves REQUEST_IDENTITIES and SIGN_REQUEST only, for unencrypted ed25519/RSA keys attached to entries tagged `ssh-agent`. `VaultController.sshSign` approves each signature through `AgentGate` (an SSH lease covers that key for any socket client) and logs it in `agentLog` as method `SSH`. Locked: no keys. See `docs/ssh-agent.md`. Never return or log a private key
- `src/leakScan.ts`, `ui/LeakScan` — leak guard (TIM-172): `wardrune leak-scan [dir...]` and Vault menu › Leak scan look for vault passwords, past passwords, TOTP seeds and API keys in `~/.claude/projects` plus chosen folders. Matches by keyed hash (raw and JSON-escaped); reports entry name, file and line only
- `src/share.ts` — share bundles (TIM-175, epic TIM-153): per-vault X25519 + Ed25519 identity in `VaultPayload.identity` (made on first use), trusted keys in `VaultPayload.contacts` (exchanged as a `wrk1.` line, checked by fingerprint). `wardrune share` seals entries by name or tag to one contact as a signed `.wrs`; `wardrune import x.wrs` (and the TUI Import) checks recipient, known sender, signature and expiry before the usual preview. Only entry fields travel: no ids, history or attachments
- `src/shamir.ts` — recovery shares (TIM-187): Shamir K-of-N over GF(256) and the `wsh1-…` share format (checksum, set id, `vaultFingerprint` from the envelope salt). `wardrune kit --shares K/N` prints sheets (`shareSheets`, QR via `qrcode-generator`); `wardrune recover` takes K hidden shares and sets a new master password, never showing the old one
- `src/paperVault.ts` — paper copy (TIM-188): `wardrune kit --paper out.html` prints the encrypted vault file (deflated, never decrypted) as numbered `wrp1:` QR parts (`qrcode-generator` SVG, 4 a page) with fingerprint, date and SHA-256; `wardrune restore --paper <folder|codes.txt>` reads images with macOS Vision via `osascript -l JavaScript` (or text lines), rebuilds, checks the hash, then `restoreVaultText`. Named errors say which part and page
- `src/qrTransfer.ts`, `src/qrListener.ts`, `src/qrHelper.ts`, `apple/` — iPhone transfer (see `docs/iphone.md`): one entry sealed in the QR, or Send all (TIM-171) as a batch sealed after the key on the pinned TLS socket; the iPhone upserts by Mac entry id. Send all takes the open vault only
- `src/types.ts` — vault and entry types
- `src/sites.ts` — bookmark site presets; `linkUrl` turns a handle or URL line into an http(s) link
- `src/opener.ts` — open an http(s) URL in the system browser; `incognito: true` (hidden vault, TIM-197) tries a Chrome incognito window first (`OpenerUnavailableError`, `UnsafeUrlError`)
- `src/ui/` — Ink screens. `App` only routes (setup / unlock / home / add / backup / restore / change-master) and calls the controller via `useVaultController`. `Home` routes its modes to `HomeList`, `EntryDetail`, `ConfirmDelete`, and `AddEntry` for edit and note→bookmark convert
- `src/ui/Frame.tsx` — shared screen chrome; fills the terminal via `useTerminalSize` (re-renders on resize — don't read `stdout.rows`/`columns` directly)
- `src/ui/useInput.ts` — screens take `useInput` from here, not from `ink`: it mutes input (and `useMouse`) while a fill or agent prompt covers the screen, which stays mounted underneath
- `docs/` + `site/` — user docs and the marketing/docs site (Astro Starlight, TIM-185, deployed to GitHub Pages by `.github/workflows/site.yml`). `site/src/content/docs` is a symlink to `docs/`, so docs are written once: frontmatter `title`/`description`, no H1, link other docs as `page.md`. New pages also go in the sidebar in `site/astro.config.mjs`. `cd site && npm run build` validates links
- `src/vault.test.ts` — crypto and file persistence; `src/vaultController.test.ts` — session flows; `src/ui/*.test.tsx` — render tests via `ink-testing-library`

## Conventions

- Persist only through `saveVault`, called from `VaultController` (screens never write the vault directly). Never write plaintext secrets or log passwords, usernames, or master keys.
- Bookmarks (`type: "bookmark"`) are links, not secrets: unmasked, copied without the clipboard auto-clear, and opened only through `openUrl` (http(s) only).
- Keep vault crypto in `src/vault.ts`. Envelope is AES-256-GCM + scrypt; do not change KDF/cipher params casually.
- Mutate entries with helpers (`addEntry`, `updateEntry`, `deleteEntry`). Preserve `id` and `createdAt` on edit.
- Reuse existing screens and form fields instead of adding parallel UI. Add/edit share `AddEntry`.
- Named vault errors (`InvalidMasterPasswordError`, `VaultCorruptError`, `EntryNotFoundError`) — follow that style for new vault failures.
- Keep the TUI small: keyboard shortcuts in the footer, mouse via `Clickable` where the existing screens already click.
