---
title: Agent Broker threat model
description: Attackers, mitigations and residual risks for the Agent Broker.
---

Scope: `wardrune mcp` and the TUI's handling of `list_credentials` and `use_credential` ([agent-broker.md](agent-broker.md)). The broker is on whenever the TUI is unlocked (TIM-173) and sees only `agent`-tagged entries. An external review is still open; see the end of this document.

## What we protect

1. **Secret values** of `agent`-tagged entries: an agent may use them, never read them.
2. **Everything else in the vault**: other entries and the master key.
3. **Where a secret goes**: only to the one https origin its entry names, and only for the methods and paths the entry allows, if it sets limits.
4. **The user's say**: no request runs without the user's approval or a lease they granted.
5. **The record**: what ran, or was refused at the prompt, is logged in the vault, where the agent can't edit or delete it (but see residual risk 7).

## Trust boundaries

```text
agent (untrusted) ──stdio JSON-RPC──▶ wardrune mcp (no key, no vault)
                                         │ Unix socket, 0600 in a 0700 dir
                                         ▼
                              TUI (holds the key; trusted)
                                ├─ policy checks + approval prompt
                                └─ curl (headers on stdin) ──https──▶ allowed origin (semi-trusted)
```

- The **agent** and everything it reads (web pages, files, tool output) are untrusted. Assume prompt injection.
- **`wardrune mcp`** is a relay. It holds no key and opens no vault, so compromising it gains nothing the socket doesn't already allow.
- The **TUI** is the trust anchor. It is the only process with the key, and the only place a request is approved.
- The **allowed origin** receives the secret by design. It is trusted with that token, not with anything else.

## Attackers

| # | Attacker | Wants |
|---|---|---|
| A1 | Prompt-injected agent | Read a secret, or send it to a host it controls |
| A2 | Agent acting beyond its brief | Use a credential the user didn't intend, or more than intended |
| A3 | Other process running as the user | Use the socket the way an agent would |
| A4 | Malicious or compromised allowed origin | Echo the secret back so the agent sees it |
| A5 | Someone with the vault file or a log export | Learn secrets from the audit log |

Out of scope: root, a debugger attached to the TUI or anything else that reads its memory, and a compromised `curl` binary. These defeat any local secret manager. Same-user malware without those powers is residual risk 6.

## Threats and mitigations

| Threat | Mitigation | Where |
|---|---|---|
| A1 reads a value from a tool reply | Replies hold names, origins, status and a redacted body; never the value. Every occurrence of the secret, or of its base64, base64url, percent-encoded or hex form, becomes `[redacted:name]`. | `redact`, `requestWithCredential` in `src/agentBroker.ts` |
| A1 reads a token an allowed origin hands back (OAuth `access_token`, session token) | Fields the entry declares are redacted from the reply and kept in memory only, for 15 min or until lock, as a credential named `<entry>.<field>` with the parent's origin and limits. It needs its own approval and is logged like any credential. A declared field that can't be redacted withholds the whole body. Live derived tokens are redacted from every reply. | `replyField`, `requestWithCredential` in `src/agentBroker.ts`; `#derived` in `src/vaultController.ts` |
| A1 confirms a guessed short secret through redaction | Secrets under 8 characters are never offered. | `MIN_SECRET_LENGTH` |
| A1 sends the secret to its own host | URL must be `https://`, exactly the entry's origin (host and port), no `user@`. curl gets the normalized URL that passed the check. No redirects. | `requestWithCredential`, `originKey` in `src/fillMatch.ts` |
| A1 steers a shared CDN or proxy to another site | `Host`, `Forwarded`, `X-Forwarded-Host` and similar headers are refused. | `ROUTING_HEADERS` |
| A1 smuggles curl options (`--proxy`, `-o`, `--config`, `--connect-to`) | The agent sends a structured request, not argv. curl runs with `-q` (ignores `~/.curlrc`), `--proto =https`, `--max-time`. | `requestWithCredential` |
| A1 puts the secret in the URL or body to leak it via logs or the origin's echo | `{{name}}` is filled only in header values. CR/LF and invalid header names are refused. | `requestWithCredential` |
| Secret visible in process listings | Headers go to curl on stdin (`-H @-`), never argv. | `runCurl` |
| A2 uses a credential the user didn't intend | Only entries tagged `agent`. Each use needs approval; the prompt shows entry, method, origin, path and query. | `credentials`, `src/agentGate.ts`, `src/ui/AgentPrompt.tsx` |
| A1/A2 uses a credential beyond its intended API calls (e.g. DELETE with a read token) | Optional per-entry allowed methods and path patterns, checked before the prompt or a lease, so neither can widen them. Out-of-limits requests are refused without a prompt and logged as blocked (at most one per credential per 10 s). Paths are matched after `..` resolution; encoded `/`, `\`, `%` and NUL are refused so a server's decoding can't add segments. No limits means any method and path (entries made before TIM-177). | `outsideLimits`, `pathAllowed` in `src/agentBroker.ts` |
| A2 stretches a lease | A lease covers one client, entry, origin and method, for 15 min or 1 h, in memory only. Lock, idle lock or quit ends all leases. Replacing the entry asks again. | `AgentGate` |
| A1/A3 floods prompts so the user approves by reflex | One prompt at a time; a deny or timeout pauses prompts for 10 s; keys pressed in the first second don't approve. The screen underneath stays intact. | `AgentGate`, `FILL_ARM_MS`, `src/ui/useInput.ts` |
| A3 connects to the socket | Socket is 0600 in a 0700 directory, so only the same user can connect. Every `use_credential` still needs approval or a lease. `list_credentials` does not: see residual risk 8. | `startFillServer` in `src/fillSocket.ts` |
| A3 rides another agent's lease | Granting a lease issues a 32-byte random token from the TUI to the relay that asked, held in memory only (not argv, env or a file) and sent back on later requests. A lease covers only that token, and a client can't choose its own, so a process without it is prompted. The token is never logged. | `AgentGate.approve`, `leaseToken` in `src/mcp.ts` |
| A3 impersonates the socket to collect a lease token | Tokens exist only after the real TUI grants one, so a fake socket listening while the TUI is closed gets nothing. The TUI takes the socket path back at start, and refuses every request once its socket file was renamed or replaced, so a fake socket can't sit between a relay and the TUI. | `stillOurs` in `startFillServer`, `src/fillSocket.ts` |
| Request keeps running after the user locks | Lock aborts the running curl and refuses an open prompt. | `VaultController.lock` |
| A5 learns secrets from the log | The log holds time, entry name, method, origin, path (no query), status and outcome. Never values, headers, query or bodies. It is inside the encrypted vault; an export is written 0600. | `agentRequest` in `src/vaultController.ts`, `exportAgentLog` in `src/vault.ts` |
| Spreadsheet runs a formula from an exported log | CSV cells starting with `=`, `+`, `-` or `@` are prefixed with `'`. | `agentLogText` |

## Residual risks

1. **A lease trusts the relay process (A3).** Leases are bound to the token the TUI issued one `wardrune mcp` process (TIM-165), not to the agent behind it. A same-user process that can read the relay's memory (a debugger, `/proc` on Linux) can take the token; that is residual risk 6. The prompt shows the asking relay's fingerprint (TIM-167), which the user can match against what `wardrune mcp` printed at start; a same-user process that has seen it could grind a relay id to match (48 bits), so a process that asks just before the real agent could still get the lease (residual risk 5). "Same relay as a lease you granted earlier" is shown only for a valid issued token, so it can't be faked. The MCP client's self-reported name is still not trusted or shown.
2. **Redaction covers plain and common encodings only (A4).** Base64 (any byte offset, so Basic auth too), percent-encoded and hex copies are scrubbed (TIM-178). An origin that returns the token split, double-encoded or otherwise transformed gets it past redaction. This needs control of the allowed origin, which already holds the token.
3. **The token's own power (A2).** Without limits, within its origin the agent can do anything the token allows, such as delete a repository. Method and path limits (TIM-177) narrow this, but don't look at the query or body, so a `POST` allowed to `/graphql` can still run any mutation. Scope tokens narrowly too, and approve writes with **This request only** rather than a lease.
4. **Response content (A1).** Response bodies go back to the agent unfiltered except for redaction. A hostile origin can inject instructions into them. The origin allowlist limits this to sites the user chose.
5. **Approval fatigue (A2).** A user who always picks "1 hour" weakens the prompt. The Agent activity log makes it visible after the fact.
6. **Same-user malware.** Anything running as the user can also read the terminal or inject keystrokes. The broker raises the cost (no value on disk, in env or argv) but does not stop it.

7. **The log can be flushed (A2, A3).** It keeps the last 500 items, so under a lease an agent can make enough cheap requests to push older records out. Refusals during the 10 s cooldown, or while another prompt is open, aren't logged, and out-of-limits refusals are logged at most once per 10 s. Export the log regularly if you rely on it.
8. **Credential names are visible without approval (A3).** While the TUI is unlocked, `list_credentials` gives any same-user process the names and origins of `agent`-tagged entries, without a prompt or a log entry. Never values.
9. **Prompts without a lease can be crowded out (A3).** A same-user program can keep the prompt busy or keep the shared cooldown running, so an agent without a lease can't get a prompt. An agent holding a lease has its own cooldown and keeps running under its lease (TIM-168). Clients without a lease can't be told apart, so their cooldown stays shared on purpose.

10. **Undeclared tokens in replies (A1, A4).** Only fields the entry lists are kept back (TIM-181). A token in a field nobody declared, in a header (curl returns only the body), or in a derived credential's own reply reaches the agent. Declare every token field an endpoint returns.

## Open items

- External review of this document and `src/agentBroker.ts`, `src/agentGate.ts`, `src/fillSocket.ts`.
