---
title: Security model
description: How Wardrune protects your vault, what it doesn't protect against, and how to report a vulnerability.
---

Wardrune keeps every secret on your machine, in one encrypted file, and only ever decrypts it in the memory of the running TUI.

## The vault file

- **Encryption:** AES-256-GCM. The key is derived from your master password with scrypt. GCM authenticates the whole file, so a tampered vault fails to open instead of decrypting to garbage.
- **Optional second factor:** a [keyfile and/or YubiKey](second-factor.md) are mixed into key derivation.
- **On disk:** secrets exist only inside the sealed envelope. Saves are atomic. Backups are encrypted the same way, and the master password is never stored.
- **One process per vault:** an instance lock stops two processes writing the same file.

## While it runs

- Copied secrets leave the clipboard after 30 seconds, or right away on lock or quit. On Wayland they're marked sensitive so clipboard history skips them.
- Revealed secrets hide again after 30 seconds. The vault locks after 5 idle minutes.
- [Turn off core dumps](configuration.md#keep-secrets-out-of-crash-dumps) so a crash can't write the key to disk.

## No network

The vault never leaves your machine. The core app makes no network calls. The features that talk to anything else are opt-in and local:

- [Browser fill](browser-fill.md): a 0600 Unix socket, the exact origin must match, and every fill needs your approval (`y` or Enter) in the terminal.
- [SSH agent](ssh-agent.md): a 0600 Unix socket that serves only keys on entries you tag `ssh-agent`, with your approval before each signature or for a time you choose.
- [iPhone transfer](iphone.md): directly between your devices on local Wi-Fi, over pinned TLS, with a one-time code.
- [Agent Broker](agent-broker.md) (sees only entries you tag `agent`): sends a token only to the one https origin its entry names, after your approval. See its [threat model](agent-broker-threat-model.md).

## Out of scope

Root, malware running as your user, a debugger attached to the TUI, and an unlocked session left unattended. These defeat any local password manager.

## Report a vulnerability

Report privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**. Please don't open a public issue. Full policy: [SECURITY.md](https://github.com/wardrune/wardrune/blob/main/SECURITY.md).
