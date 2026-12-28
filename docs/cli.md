---
title: CLI
description: Every wardrune command.
---

`wardrune` with no arguments opens the TUI. The other commands run without it.

```bash
wardrune                         # open the TUI
wardrune backup [path]           # write an encrypted vault copy
wardrune restore [--force] <path>
wardrune restore [--force] --paper <folder|codes.txt>  # rebuild from a paper copy
wardrune export [--force] <path> # plaintext Wardrune JSON
wardrune import <path>           # unlock, preview, then confirm
wardrune key                     # print your public key and fingerprint
wardrune trust <name> <key>      # trust someone's public key
wardrune share --to <name> (--entry <name> | --tag <tag>) [--expires <days>] [--force] <out.wrs>
wardrune kit                     # print an emergency kit (no secrets)
wardrune kit --shares K/N        # print K-of-N recovery shares of the master password
wardrune recover                 # rebuild the master password from shares and set a new one
wardrune kit --paper [--force] <out.html>  # printable QR copy of the encrypted vault
wardrune browser install         # let the browser extension fill logins
wardrune browser uninstall       # remove the browser fill host
wardrune mcp                     # Agent Broker MCP relay
wardrune agent setup [.env]      # vault, credentials and MCP config for your agent in one go
wardrune agent import <.env>     # turn .env keys into Agent Broker credentials
wardrune leak-scan [dir...]      # find vault secrets in agent transcripts and folders
wardrune agent-log --export <path> [--format json|csv] [--force]
```

| Command | Details |
| --- | --- |
| `backup`, `restore` | [Backup and restore](backup.md) |
| `export`, `import` | [Import and export](import.md) |
| `key`, `trust`, `share` | [Share entries](import.md#share-entries) |
| `kit` | [Emergency kit](backup.md#emergency-kit) |
| `kit --shares`, `recover` | [Recovery shares](backup.md#recovery-shares) |
| `kit --paper`, `restore --paper` | [Paper copy](backup.md#paper-copy) |
| `browser` | [Browser fill](browser-fill.md) |
| `mcp`, `agent-log` | [Agent Broker](agent-broker.md) |
| `agent setup` | [Agent Broker setup](agent-broker.md#setup) |
| `agent import` | [Import a .env file](agent-broker.md#import-a-env-file) |
| `leak-scan` | [Leak scan](agent-broker.md#leak-scan) |

## Passwords on stdin

`export`, `agent-log`, `leak-scan`, `key`, `trust`, `share` and `kit --shares` prompt for the master password without echo. Scripts can pipe it as one line on stdin. Don't pass it with `echo` on a command line, where it lands in shell history. `agent setup` and `agent import` need an interactive terminal, since they ask for each key's origin. So do `recover` and `import`, which also asks you to confirm its preview.

`--force` replaces a file that already exists. Without it, Wardrune refuses to overwrite, except `backup`, which takes no `--force` and replaces an existing file.
