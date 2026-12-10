---
title: Browser fill
description: Fill logins in Chrome, Chromium or Brave from the running TUI, approved in the terminal.
---

Fill a login in Chrome, Chromium or Brave from the running Wardrune TUI. Local only: no server, no network calls, no clipboard.

## Setup (macOS or Linux; Chrome, Chromium or Brave)

```bash
wardrune browser install
```

`install` writes the host manifest for each of those browsers that has a profile on this machine (Chrome when none does yet), and prints where the extension folder is. Run it again after installing another browser.

Upgrades don't need a reinstall. Under Homebrew the host and the extension folder are pinned through `$(brew --prefix)/opt/…`, which `brew upgrade` repoints. With npm, the host runs the Node binary and package you installed with, so run `install` again only if you remove that Node version, or once if you set up browser fill with Wardrune 1.0.0.

1. Open `chrome://extensions` (`brave://extensions` in Brave), turn on **Developer mode**, click **Load unpacked**, and pick the `extension/` folder that `install` printed. Its id must be `cfnelpioilajkdodggejgljdjfcncopl` (pinned by the `key` in its manifest).
2. Restart Wardrune. It opens its fill socket only once the host is installed.
3. On a login page, click the Wardrune toolbar button (or press Ctrl+Shift+L). Switch to the terminal, check the site, pick the entry and press `y`. Keys pressed in the first second after the prompt appears don't approve it, so a keystroke meant for another screen can't approve a fill.

`wardrune browser uninstall` removes the host manifest and wrapper. You can also remove the extension in the browser.

After upgrading Wardrune (or switching Node versions), run `wardrune browser install` again: the host is pinned to the exact Node and Wardrune paths. If the extension folder it prints has changed, as it does after `brew upgrade`, load that folder in place of the old one.

The badge shows why nothing was filled. `OFF` means no Wardrune is running, and `LOCK` means it is locked. `NONE` means no password entry has this exact site, and `NO` means you denied it (requests are refused for 10 s after that). `BUSY` means another request is open, `TIME` means 30 s passed with no answer, and `FORM` means the page has no visible password field.

## How it works

```
Toolbar click ─> extension reads tab.url ─> native messaging (the browser starts the host)
  ─> host relays to $WARDRUNE_HOME/wardrune.sock (0600) ─> TUI prompt ─> y
  ─> { username, password } of the chosen entry ─> extension fills the top frame
```

- The host (`dist/nativeHost.js`, started through `$WARDRUNE_HOME/native-host.sh`) has no key and never reads the vault file. It only relays to the TUI that is already unlocked, and never takes the instance lock.
- Request: `{"v":1,"type":"fill","origin":"https://github.com"}`. Reply: `{ok:true, username, password}` or `{ok:false, reason}`. Nothing else crosses the pipe. There is no list, search, notes, API keys, TOTP, attachments, history, writes, or master password. Messages are capped at 4 KB and never logged.

## Security model

- **Who may start the host**: the host manifest's `allowed_origins` lists only the pinned extension id. The host also exits unless the browser passes that origin as its first argument. This stops other extensions. It does not stop a program running as you, which can reach the socket directly. That is why **every fill needs `y` in the terminal**, where neither a web page nor the extension can reach.
- **Matching**: the page and the entry `url` must have the same scheme, host and port. The only allowance is one leading `www.`, which is ignored. A bare `github.com` in an entry means `https://github.com`. Subdomains never match, because of shared hosts like `*.github.io`, so add an entry for `login.example.com` if you need one. IDN hosts are compared in punycode, so a lookalike shows up as `xn--…` in the prompt and does not match.
- **Locked or idle**: a locked vault answers `locked` and is never unlocked from the browser. Requests do not reset the idle timer. Idle lock, `l`, or quitting cancels an open prompt.
- **Malicious page**: the extension reads the tab URL from the browser, not from the page. It has no listeners a page can reach (no `externally_connectable`, no content scripts). It fills only visible fields in the top frame, never iframes or hidden fields. It drops the reply if the tab navigated away while you decided.
- **Compromised extension**: it can ask for any site, and the prompt shows which. It gets only what you approve. It cannot list the vault, write to it, unlock it or keep it unlocked. It's loaded unpacked from the installed package, so it never auto-updates: it changes only when you upgrade Wardrune.
- **Encryption on the pipe**: none, on purpose. Both hops are local (a stdio pipe and a 0600 socket in the 0700 vault dir). The only party that could read them is a program running as you, and encrypting against it would need a key stored next to it.

Not supported: Firefox, Windows, TOTP fill, two-step login pages without a password field, or saving logins from the browser.
