---
title: Keyboard shortcuts
description: Keys for the home list, entry screens and prompts. The footer of each screen lists them too.
---

Every screen shows its keys in the footer. Where a screen has buttons, the mouse works too.

## Home list

| Key | Action |
| --- | --- |
| `↑` `↓` | Move |
| `/` | Filter by name |
| `t` | Cycle the entry type shown |
| Enter | Open entry |
| `a` | Add entry |
| Tab | Focus the **Vault** menu |
| `l` | Lock |
| `q` | Quit |

The **Vault** menu holds Create encrypted backup, Restore encrypted backup, Import entries, Export plaintext, Change master password, Health check, Leak scan, and, when available, Restore deleted entry, Agent activity and Send all to iPhone.

The health check lists reused, weak and old passwords, and API keys past their expiry date. An API key entry has an optional **expires** date (`YYYY-MM-DD`, blank for none); from 14 days before it, the entry list marks the key with `!` and shows a warning line under the list.

## Entry

| Key | Action |
| --- | --- |
| `c` | Copy the secret (clipboard clears after 30 s) |
| `t` | Copy the TOTP code |
| `1`–`5` | Copy an old password from history |
| `r` | Reveal or hide (hides itself after 30 s) |
| `e` | Edit |
| `s` | Send to iPhone (macOS) |
| Tab | **More** menu: pin, attachments, delete and so on |
| Esc | Back |

On a bookmark, `↑` `↓` select a link, Enter opens it in your browser and `c` copies it.

## Unlock and setup

| Key | Action |
| --- | --- |
| Tab | Switch field |
| Enter | Unlock or create |
| `Ctrl+R` | Restore from a backup |
| `Ctrl+C` | Quit |

## Prompts

Browser fill and Agent Broker requests cover the screen with a prompt. `y` or Enter approves, `n` or Esc denies. Approval keys don't count in the first second, so a keystroke meant for something else can't approve.
