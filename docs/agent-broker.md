---
title: Agent Broker
description: Let an AI agent call an API with a token it never sees.
---

Let an AI agent use an API token without ever seeing it. The agent asks Wardrune to make an HTTPS request with a named credential. The running TUI fills the token into a header, runs `curl` itself, and returns the response with the token redacted.

It's on whenever the TUI is unlocked, but sees only entries you tag `agent`. Every request needs your approval in the terminal, or a lease you granted earlier. To turn it off, remove the `agent` tag from your entries.

Works on macOS and Linux. On Windows, `wardrune mcp` and `wardrune agent setup` exit with a message saying so.

## Setup

One command takes you from install to your agent's first approved call:

```bash
wardrune agent setup        # or: wardrune agent setup path/to/.env
```

It:

1. Creates your vault if there isn't one (master password asked twice, 12 or more characters), or unlocks it.
2. Offers to [import](#import-a-env-file) the `.env` in the current folder, or the one you named. Without one, it offers to add a single API key by hand: a name, the one https origin it may be sent to, and the key, typed without echo.
3. Registers `wardrune mcp` with Claude Code (`claude mcp add --scope user`, so every project sees it) after asking, if `claude` is on your PATH, and prints the `mcpServers` JSON for other MCP clients such as Cursor or Claude Desktop. The command points at the `wardrune` you ran and carries `WARDRUNE_HOME` when it's set.
4. Offers to start the TUI. Unlock it, restart your agent, and ask it to call your API with the credential. Approve the request with `y`.

It never changes or deletes the `.env` file, prints no secret, and runs again safely: an existing vault is unlocked, and a Claude Code server already named `wardrune` is left alone (`claude mcp remove wardrune` to register again).

### By hand

1. In Wardrune, store the token as an **API key** entry. Set its URL to the one origin it may be sent to, for example `https://api.github.com`, and give it the tag `agent`. Password entries tagged `agent` work too; their password is the secret.
2. Start the TUI and unlock it:

   ```bash
   wardrune
   ```

3. Register the MCP server with your agent. For Claude Code:

   ```bash
   claude mcp add wardrune -- wardrune mcp
   ```

   Use `npx -y wardrune mcp` if `wardrune` isn't on your PATH. Set `WARDRUNE_HOME` for the server if your vault isn't in `~/.wardrune`.

## Import a .env file

If your tokens live in a `.env` file, turn them into `agent` credentials in one go:

```bash
wardrune agent import .env
```

It asks for the master password, lists each key with its length (never its value), and asks for the one https origin that key may be sent to, such as `api.github.com` or `https://api.openai.com`. Leave it blank to skip the key. Origins only: no path, port is fine. Keys with an empty value or fewer than 8 characters are skipped, since the broker won't use them, and so are keys named like an `agent` credential you already have, since two credentials with one name both stop working. The usual import preview follows, then nothing is saved until you answer `y`.

Each key becomes an **API key** entry named after the key, tagged `agent`, with that origin. Wardrune then prints the placeholder for each, e.g. `{{GITHUB_TOKEN}}`. `wardrune agent setup` runs this same import, then registers the MCP server. The file is parsed with Node's own `.env` parser and is never changed or deleted. Delete it yourself once your agent uses Wardrune, since any agent that can read your project can read the file. Add method and path limits afterwards by editing the entry.

## Method and path limits

An `agent` entry can also limit what it may be used for. Edit the entry and fill in:

- **methods**: e.g. `GET` or `GET, POST`. Any of `GET HEAD POST PUT PATCH DELETE`; list `HEAD` too if the agent needs it, `GET` doesn't imply it.
- **paths**: patterns, e.g. `/user /repos/me/*`. `*` matches within one path segment, `**` matches across segments (`/repos/me/**` covers `/repos/me/x/issues/1`). Everything else is literal and case-sensitive. The query string isn't checked.

A blank field allows anything, as before limits existed: entries saved earlier keep working unchanged. A request outside the limits is refused without a prompt and recorded in Agent activity as **outside limits**. Limits are checked on every request, before any prompt or lease, so a lease never widens them. The path is checked after `.` and `..` segments are resolved, and a path holding an encoded `/`, `\`, `%` or NUL (`%2F`, `%5C`, `%25`, `%00`) is refused outright, since servers decode those differently. `list_credentials` and the Agent request prompt show the limits.

## Expiry dates

Give an API key entry an **expires** date (`YYYY-MM-DD`) and Wardrune warns on the home screen from 14 days before it. Once the date has passed, the health check lists the key and the Agent request prompt says it has expired. The request still runs if you allow it; Wardrune doesn't know whether the service has really revoked the key.

## Tokens in replies

Some endpoints hand back another credential, such as an OAuth `access_token` or a session token. List those reply fields in the entry's **returns** field, e.g. `access_token` or `data.session.token` (dotted paths into a JSON reply; a form-encoded reply like `access_token=...&scope=repo` works for top-level fields).

When a reply has one of those fields, Wardrune replaces its value with `[redacted:github.access_token]` (credential name, a dot, the field) and keeps it in memory as a credential of that name. The agent is told the name and can put `{{github.access_token}}` in a header of a later call. A derived credential:

- may only be sent to its parent's origin, with the parent's current method and path limits. Untagging the parent, or removing the field from **returns**, ends it at once;
- needs its own approval or lease, like any credential, and its uses are logged under its own name;
- is redacted from every later reply, whichever credential made it;
- expires after 15 minutes, and lock, idle lock or quitting drops it sooner. A newer reply replaces it. It is never written to the vault.

A field missing from a reply is skipped. If a declared field holds something other than a string, or a copy Wardrune can't redact (an unusual JSON escape), the agent gets `[withheld: ...]` instead of the body. Values shorter than 8 characters or with a line break are redacted but not kept. Don't name another `agent` entry like a derived one (`github.access_token`): two credentials with one name both stop working. Derived credentials don't derive more; a token in their own replies reaches the agent unless their parent's redaction or another live token's covers it.

## Tools

- `list_credentials`: the names, allowed origins and any method and path limits of entries tagged `agent`, plus live [tokens kept from replies](#tokens-in-replies) with their expiry. Never values.
- `use_credential`: `{credential, method, url, headers, body?}`. Waits for your approval in the TUI (up to 30 s) unless a lease covers it. Put `{{name}}` in a header value, e.g. `Authorization: Bearer {{github}}`. Returns `HTTP <status>` and the body (64 KB max), with every occurrence of the secret, and of its base64 (standard or URL-safe, padded or not, including inside a Basic auth string), percent-encoded and hex forms, replaced by `[redacted:name]`.

## Approval and leases

The first `use_credential` call for a credential covers the TUI with **Agent request**: the credential, method, origin, path and query, and which relay is asking. The screen underneath stays open, so a half-typed form survives. Pick how long to allow it with ↑↓ and press `y`:

- **This request only**
- **15 minutes** or **1 hour**: later calls from the same `wardrune mcp` process with the same entry, origin and method run without asking until the lease ends. A GET lease doesn't cover DELETE, and replacing the entry asks again.

A lease belongs to the `wardrune mcp` process that asked. When you grant one, the TUI gives that process a random token, which it keeps in memory and sends with later requests; a lease covers only that token. Another program, or another agent session with its own `wardrune mcp`, is asked again. The TUI makes the token, so a program pretending to be the TUI's socket before it starts learns nothing it can use, and the TUI stops answering if its socket file is renamed or replaced while it runs.

**Which relay is asking.** `wardrune mcp` prints `wardrune mcp: relay xxxx-xxxx-xxxx` to stderr when it starts, and the prompt shows the same fingerprint. Where that line appears depends on the agent: usually its MCP server log or debug output. If you can see it, check they match before granting a lease. The fingerprint is a hint, not proof: a program running as you that has seen it could make another relay id with the same fingerprint. When the prompt also says **Same relay as a lease you granted earlier**, the request carries the lease token Wardrune issued, which can't be faked that way.

`n` or Esc denies. After a deny or a 30 s timeout, further requests are refused without asking for 10 s, so a retrying agent can't keep the prompt up. The pause applies to that relay if it holds a lease, and otherwise to every relay without one, so another program's refusals can't lock out an agent you already gave a lease. A relay with a lease also keeps running under it while another relay's prompt is open. Keys pressed in the first second don't approve, so a keystroke meant for another screen can't. Leases live in memory only: lock, idle lock or quitting ends them all.

## Agent activity

Each request that ran, was denied or got no answer at the prompt, or fell outside the entry's limits, is recorded in the encrypted vault: time, credential name, method, origin, path (no query), HTTP status, and whether it was approved at the prompt, ran under a lease, was denied, timed out or was blocked by limits. Refusals while another prompt is open or during the cooldown after a refusal aren't recorded, and at most one out-of-limits request per credential is recorded every 10 s. Never the secret, headers or response. See it from **Vault → Agent activity**. The last 500 are kept. Type (or press `/`) to filter by credential name, origin or path; `o` cycles the outcome shown (all, approved, leased, denied, timed out, outside limits); Esc clears both.

To export it, for an audit or a spreadsheet:

```bash
wardrune agent-log --export agent-log.csv --format csv
```

It asks for the master password and writes JSON (the default) or CSV, readable only by you. Like the log itself, the file holds no secret values. Add `--force` to replace an existing file.

## Leak scan

Agents can still see a secret some other way: pasted into a chat, read from a `.env` file, echoed by a tool. The leak scan looks for your vault's passwords (current and past), TOTP seeds and API keys in agent transcripts (`~/.claude/projects`) and a folder you choose, offline:

```bash
wardrune leak-scan ~/code/my-project
```

Or **Vault → Leak scan** in the TUI. Each hit shows the entry name, file and line, never the value. Values are matched by keyed hash, as written and as escaped inside a JSON string. Values shorter than 6 characters, binary files, symlinks, `.git` and `node_modules` are skipped. Rotate any secret it finds and delete the transcript. URL-encoded, base64 or otherwise re-encoded copies aren't found.

## Security model

The full threat model, with attackers, mitigations and residual risks, is in [agent-broker-threat-model.md](agent-broker-threat-model.md).

- **The value stays in the TUI.** `wardrune mcp` has no key and never opens the vault. It relays to the TUI's 0600 socket, the same one browser fill uses. The TUI runs `curl` with the filled headers on curl's stdin (`-H @-`), so the token is never in a process argument list or in anything sent back.
- **Optional method and path limits.** Checked before the prompt and on every leased request; see [Method and path limits](#method-and-path-limits).
- **One origin per credential.** The request URL must be `https://` and have exactly the entry URL's host and port, with no `user@` part. Subdomains and other ports don't match. Redirects aren't followed. curl gets the normalized URL that passed the check, so its parser can't read a different host. `Host`, `Forwarded` and `X-Forwarded-Host`-style headers are refused, so a shared CDN can't be steered to another site.
- **Structured requests, not curl arguments.** The agent can't pass curl flags, so it can't use `--proxy`, `--config`, `-o` or `--connect-to` to send the token elsewhere. `~/.curlrc` is ignored. Placeholders work only in header values, not the URL or body. Header values with control characters (other than tab) are refused, so a value can't split or cut the header line.
- **Opt-in per entry.** Only entries tagged `agent` are visible. Secrets shorter than 8 characters are never visible, because redaction would let an agent confirm guesses.
- **Locking stops it.** A locked TUI refuses everything, and locking kills a request that is still running. One approved request runs at a time; the next waits for it to finish.

## Known gaps (the rest of TIM-152)

- **A lease trusts the process that holds it.** Leases are bound to one `wardrune mcp` process, not to the agent behind it. Malware running as you that can read that process's memory could take its token, but such malware can also read your terminal. The relay fingerprint in the prompt helps you tell agents apart, but another program could copy it, so grant a lease only when you just asked your agent to do something.
- **Redaction covers the secret and its common encodings only.** Plain, base64 (standard and URL-safe, with or without padding, at any byte offset), percent-encoded and hex copies are scrubbed. A server that echoes the token split up, reversed, hashed, double-encoded or otherwise transformed would get past it. An attacker would need control of the allowed origin to do that.
- **A response can still act on your behalf.** Without limits, the agent can do anything the token allows on the allowed origin, such as delete a repo with a GitHub token. Set method and path limits, and scope tokens narrowly too: limits can't see the request body or query.
