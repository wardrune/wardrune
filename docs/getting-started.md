---
title: Getting started
description: Install Wardrune from source and create your first vault.
---

Wardrune is a password manager that runs in your terminal. Your vault is one encrypted file on your disk. There is no account, no server and no sync service.

## Requirements

- Node.js 22 or later
- macOS or Linux, in an interactive terminal

## Install

Wardrune installs from source for now:

```bash
git clone https://github.com/wardrune/wardrune.git
cd wardrune
npm install
npm run build
npm link        # puts `wardrune` on your PATH
```

Skip `npm link` and run `npm start` from the checkout if you'd rather not link it.

## Create your vault

```bash
wardrune
```

The first run asks for a master password and creates the vault at `~/.wardrune/vault.json`. Wardrune can't recover a forgotten master password, so write it down somewhere safe. [`wardrune kit`](backup.md#emergency-kit) prints a sheet for that.

From the home list: `a` adds an entry, `/` filters, Enter opens one, `l` locks and `q` quits. See [Keyboard shortcuts](shortcuts.md) for the rest.

## Add a login

Press `a` to add an entry. Leave the type set to **password** and use Tab to move through the fields. Enter a password or press Ctrl+G to generate one, then press Ctrl+S to save.

![Terminal demo of adding a sample login, generating a masked password, and saving the entry](assets/demos/add-login.gif)

## Find a login

Press `/` and type part of the entry name. Press Enter to focus the results, then Enter again to open the selected entry. Press `l` when you're ready to lock the vault.

![Terminal demo of filtering a sample vault for a mail login, opening it with the password masked, and locking the vault](assets/demos/browse-vault.gif)

Coming from another password manager? [Import your entries](import.md).

## Linux

Copying needs a clipboard tool: `wl-clipboard` on Wayland (2.3+ so copied secrets are marked sensitive and kept out of clipboard history), or `xclip`/`xsel` on X11. On Arch:

```bash
sudo pacman -S --needed nodejs npm wl-clipboard
```

Bookmarks open in a private window in Chrome, Chromium or Brave, else in your default browser (`xdg-open`). To launch Wardrune from a key on Hyprland, add a line like this to `~/.config/hypr/bindings.conf`:

```text
bind = SUPER SHIFT, P, exec, uwsm app -- $terminal -e wardrune
```

Sending entries to iPhone is macOS only.

## Next steps

- [Back up your vault](backup.md), automatically if you like
- [Add a keyfile or YubiKey](second-factor.md) as a second unlock factor
- [Fill logins in your browser](browser-fill.md)
- [Read the security model](security.md)
