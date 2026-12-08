---
title: Roadmap
description: What Wardrune does today and what comes next.
---

Setup, unlock, typed entries, search, pinning, tags, masked secrets, clipboard copy (auto-clear), password generation, lock and idle auto-lock, change master password, encrypted backup/restore and auto-backup, import/export, TOTP, password health, browser fill, iPhone transfer, Agent Broker, share bundles and per-entry history all work. Envelope stays AES-256-GCM + scrypt.

## Done

- [x] Search, scroll, pin and tag entries on Home (TIM-47).
- [x] Mask secrets on detail until reveal; generate passwords with length and charset options on add/edit.
- [x] Clear the clipboard after copy, and keep copies out of clipboard history (TIM-145).
- [x] Lock without quitting, idle auto-lock, change the master password.
- [x] Backup and restore from the TUI and CLI; daily auto-backup to `WARDRUNE_BACKUP_DIR`.
- [x] Export entries (TIM-44); import Wardrune JSON, CSV, Bitwarden, 1Password, KeePass and browser exports (TIM-122).
- [x] TOTP (TIM-46) and offline password health check (TIM-129).
- [x] Keyfile or YubiKey second unlock factor (TIM-130).
- [x] Browser fill over native messaging, approved in the terminal (TIM-131).
- [x] iPhone transfer by QR, with Send all (TIM-116, TIM-171).
- [x] Agent Broker: agents use a secret without seeing it, with approvals, leases and an audit log; on by default (TIM-157, TIM-161, TIM-173).
- [x] Leak scan: find vault secrets in agent transcripts and a workspace (TIM-172).
- [x] Check that auto-backups decrypt, and warn if none has passed in 30 days (TIM-174).
- [x] Identity keys and signed `.wrs` share bundles, keys swapped by fingerprint (TIM-175).
- [x] Encrypted per-entry version history; restore edited or deleted entries from the TUI (TIM-176).
- [x] SSH agent backed by vault keys, approved per signature (TIM-179).
- [x] Agent Broker limits by method and path, .env import, short-lived returned tokens, API key expiry and activity filters (TIM-177, TIM-180–TIM-183).

## Now

- [ ] Public source repo and live docs site (TIM-186).
- [ ] Install in one line with `npm i -g wardrune` or Homebrew, with signed release checksums (TIM-189).
- [ ] `wardrune agent setup`: from install to an agent's first approved call in two minutes (TIM-190).

## Next

- [ ] Offline signed license files, verified locally with no phone-home; an expired license never locks you out of your data (TIM-191).
- [ ] Team Agent Policy: admin-signed limits on what agents may call across a team, plus audit export (TIM-192). Personal use stays free and open source.
- [ ] LAN peer sync between your own devices (TIM-153).
- [ ] iPhone app on TestFlight and the App Store.

## Later

- [ ] Swap share keys by QR as well as fingerprint (TIM-153).
- [ ] More backup targets with their own schedules, and paper/QR cold backup (TIM-154, TIM-188).
- [ ] Shamir K-of-N recovery shares for the master password (TIM-187).
- [ ] Hardware-bound unlock beyond YubiKey HMAC: FIDO2, Secure Enclave, TPM (TIM-155).
- [ ] Argon2id option and post-quantum hybrid for sharing, each with its own reviewed ticket (TIM-155).

## Won't do

- Full TUI end-to-end suite — vault crypto/persistence tests already cover the main risk; an Ink/PTY harness is brittle relative to app size.
