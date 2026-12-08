# Agent Broker (spike, TIM-157)

Let an AI agent use an API token without ever seeing it. The agent asks Wardrune to make an HTTPS request with a named credential. The running TUI fills the token into a header, runs `curl` itself, and returns the response with the token redacted.

This is a spike: it's off by default, and there's no per-request approval yet.

## Setup

1. In Wardrune, store the token as an **API key** entry. Set its URL to the one origin it may be sent to, for example `https://api.github.com`, and give it the tag `agent`. Password entries tagged `agent` work too; their password is the secret.
2. Start the TUI with the broker on and unlock it:

   ```bash
   WARDRUNE_AGENT_BROKER=1 wardrune
   ```

3. Register the MCP server with your agent. For Claude Code:

   ```bash
   claude mcp add wardrune -- wardrune mcp
   ```

   Use `node /path/to/wardrune/dist/index.js mcp` if `wardrune` isn't on your PATH. Set `WARDRUNE_HOME` for the server if your vault isn't in `~/.wardrune`.

## Tools

- `list_credentials`: the names and allowed origins of entries tagged `agent`. Never values.
- `use_credential`: `{credential, method, url, headers, body?}`. Put `{{name}}` in a header value, e.g. `Authorization: Bearer {{github}}`. Returns `HTTP <status>` and the body (64 KB max), with every occurrence of the secret replaced by `[redacted:name]`.

## Security model

- **The value stays in the TUI.** `wardrune mcp` has no key and never opens the vault. It relays to the TUI's 0600 socket, the same one browser fill uses. The TUI runs `curl` with the filled headers on curl's stdin (`-H @-`), so the token is never in a process argument list or in anything sent back.
- **One origin per credential.** The request URL must be `https://` and have exactly the entry URL's host and port, with no `user@` part. Subdomains and other ports don't match. Redirects aren't followed. curl gets the normalized URL that passed the check, so its parser can't read a different host. `Host`, `Forwarded` and `X-Forwarded-Host`-style headers are refused, so a shared CDN can't be steered to another site.
- **Structured requests, not curl arguments.** The agent can't pass curl flags, so it can't use `--proxy`, `--config`, `-o` or `--connect-to` to send the token elsewhere. `~/.curlrc` is ignored. Placeholders work only in header values, not the URL or body.
- **Opt-in twice.** Only entries tagged `agent` are visible, and only when the TUI runs with `WARDRUNE_AGENT_BROKER=1`. Secrets shorter than 8 characters are never visible, because redaction would let an agent confirm guesses. Hidden-vault entries are never visible.
- **Locking stops it.** A locked TUI refuses everything, and locking kills a request that is still running. One request runs at a time; others get a busy error.

## Known gaps (the rest of TIM-152)

- **No approval prompt.** Any program running as you can reach the socket, list the tagged credentials and make requests with them to their allowed origin. It still can't read a value. Next step: per-request approval in the TUI with time-boxed leases.
- **Redaction is exact-match.** A server that echoes the token base64-encoded, URL-encoded or split up would get past it. An attacker would need control of the allowed origin to do that.
- **No audit log** of which agent used what.
- **A response can still act on your behalf.** The agent can do anything the token allows on the allowed origin, such as delete a repo with a GitHub token. Scope tokens narrowly.
