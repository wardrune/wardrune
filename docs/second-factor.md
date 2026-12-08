---
title: Keyfile and YubiKey
description: Require a keyfile, a YubiKey, or both, in addition to the master password.
---

Optionally, Wardrune can need more than the master password to open the vault. A keyfile and a YubiKey are both mixed into key derivation, KeePassXC style, so the vault can't be opened without them. Offline only.

:::caution
Lose the keyfile or YubiKey and the vault is gone. Keep a copy of the keyfile, or a second YubiKey programmed with the same secret.
:::

## Turn it on

1. In the TUI, open **Change master password**.
2. Give a keyfile path (for example on a USB stick), and/or type `y` to also need a YubiKey.
3. Save. The vault is re-sealed with the new factors.

The YubiKey uses HMAC-SHA1 challenge-response in slot 2, through [`ykman`](https://developers.yubico.com/yubikey-manager/), which must be installed.

## Unlocking

Unlock asks for the keyfile path. Set `WARDRUNE_KEYFILE` to prefill it; CLI commands use it too.

## Turn it off

On **Change master password**, type `none` for the keyfile and clear the YubiKey field.
