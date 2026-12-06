# TIM-127: Passkey storage (research)

Status: research only, nothing implemented. The hard constraint is offline-first: every path below must work with no network calls.

## TL;DR

- Storing a passkey is easy. It's a P-256 private key plus a few identifiers, and it fits the existing encrypted vault without any crypto changes. Node's `crypto` can already produce WebAuthn signatures with no new dependency.
- **Using** a passkey is the hard part. A browser accepts a passkey only from an authenticator it knows about: its own extension API, or the operating system's credential provider. A terminal app can't be either of these alone.
- Storage on its own (with import) is worth about as much as a backup. You can't sign in with it.
- **Recommendation:** don't ship passkeys yet. Build TIM-131 (browser extension, native messaging, and a local connection to the unlocked TUI) first. Then add passkeys as a second feature on the same channel. Keep the macOS Credential Provider extension as a later, separate decision.

## 1. What a password manager has to do

A passkey is a WebAuthn **discoverable credential**. In a WebAuthn ceremony the password manager plays the authenticator.

**Data to store for each passkey:**

| Field | Notes |
| --- | --- |
| `credentialId` | Random bytes (16–64) chosen at registration. Sent to the site, so not secret. |
| `rpId` | The relying party's domain, such as `github.com`. Used for matching instead of a URL. |
| `userHandle` | Opaque user ID from the site (up to 64 bytes). Returned with every assertion. |
| `userName`, `userDisplayName` | Shown to the user only. |
| private key | ES256 (P-256, COSE alg -7) in nearly every case. Store it as PKCS#8 (138 bytes DER). **This is the secret.** |
| `signCount` | Synced passkeys almost always use 0, and sites must accept 0. Some keys use a hidden counter. |
| `createdAt`, flags | Backup Eligible / Backup State (BE/BS) are both 1 for a synced or exportable passkey. |

**Registration** (`navigator.credentials.create`): generate a key pair and a random `credentialId`. Return an attestation object with format `"none"`. It holds the `authenticatorData`: `SHA-256(rpId)`, the flags byte (UP, UV, BE, BS, AT), the 4-byte counter, and the attested credential data (AAGUID, credentialId, COSE public key).

**Assertion** (`navigator.credentials.get`): find credentials whose `rpId` matches and let the user pick one. Build `authenticatorData` and sign `authenticatorData || SHA-256(clientDataJSON)` with ES256, DER-encoded. Return the signature, `authenticatorData`, `userHandle` and `credentialId`. The browser builds `clientDataJSON`, which includes the challenge and the origin. The authenticator only has to check that the origin's host is `rpId` or a subdomain of it.

User verification (UV) means the manager confirmed the user is present, for example with an unlocked vault plus a confirm keypress. Wardrune's master-password unlock and idle lock fit this.

Checked in this repo with Node 22 stdlib: `crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })` and `crypto.sign('sha256', data, { key, dsaEncoding: 'der' })` produce valid WebAuthn signatures. No new dependency is needed.

## 2. Integration paths on macOS for a local Node TUI

### A. Browser extension + native messaging (shares its base with TIM-131)

The extension injects a script into the page (MV3, `world: "MAIN"`) that wraps `navigator.credentials.create` and `navigator.credentials.get`. It forwards a request to its service worker, then to a **native messaging host** (stdio JSON, registered with a manifest under `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`). If Wardrune declines a request, the extension falls back to the browser's own handler. Bitwarden and 1Password ship passkeys this way.

- Works in Chrome, Edge, Brave and Firefox. Safari would need a Safari Web Extension packaged in a native app.
- The extension computes origin and `clientDataJSON` from the page itself, so a malicious page can't spoof the `rpId`.
- **The gap in Wardrune today:** the unlocked session lives inside the TUI process (`VaultController`), and `src/instanceLock.ts` allows one process per vault. Chrome starts a native host process for each connection, so that host can't open the vault itself. It has to talk to the running TUI over a local channel. A Unix domain socket in the vault dir with `0600` permissions would do. Both TIM-131 (password fill) and passkeys need this channel, plus a "request pending, press y to approve" prompt in the TUI.
- Signing stays in Node inside the TUI process, so private keys never leave it. The extension sees only public data and signatures.
- `src/opener.ts` opens links in Chrome **incognito**. Extensions don't run there unless the user turns on "Allow in Incognito".

Rough effort: the IPC, native host and approval prompt are about one week, counted once for TIM-131. Passkey assertion in the extension shim is 3–5 days on top. Registration (create) is about 3 more days.

### B. macOS Credential Provider extension (AuthenticationServices)

This is the system route. Wardrune would ship an app extension that subclasses `ASCredentialProviderViewController` and sets `ProvidesPasskeys` in `ASCredentialProviderExtensionCapabilities`. It needs the `autofill-credential-provider` entitlement on both the host app and the extension. Third-party passkey providers are supported on macOS 14 and later. The user enables Wardrune in System Settings, and Safari and other apps that use the system WebAuthn sheet then offer it. Whether Chrome on macOS uses third-party system providers should be checked when this is taken up.

- Requires a signed native app. `apple/` already has a Mac app (`apple/Mac/QRDisplayApp.swift`) and shared Swift code (`apple/Shared/`) that could host the extension.
- The extension runs sandboxed, in a separate process from the TUI. It needs one of two things. It could read and decrypt `vault.json` itself, which means Swift has to match the scrypt + AES-256-GCM envelope; CryptoKit has AES-GCM but not scrypt, so that needs a vendored scrypt. Or it could reach the running TUI over an app-group socket. The second keeps a single implementation of the crypto.
- Developer forum reports on macOS 26 say third-party providers must set BE=BS=1, and that the AAGUID is overwritten with zeros. Neither matters for a synced-style vault.
- The same extension also opens the way to OS-level **Credential Exchange (CXP)** import from Apple Passwords and others. See section 3.
- The Wardrune iPhone app could get its own iOS credential provider extension later. That would cover iOS passkeys from the phone vault, but it's a separate vault and a separate feature.

Rough effort: 2–3 weeks, mostly spent on signing and entitlement setup, sandbox IPC and Swift UI. It's the highest-quality result but a large step for a TUI-first project.

### C. Paths ruled out

- **Hybrid (phone as authenticator, "scan QR on another device")** needs BLE plus a tunnel relay server on the internet. That violates the offline-only constraint.
- **Virtual USB/HID FIDO authenticator** means a DriverKit system extension on macOS: special Apple entitlements and a heavy maintenance load for one user.
- **Wardrune as a CLI that a site calls directly** isn't possible. Browsers never accept WebAuthn responses from outside their authenticator stack.

## 3. What can be stored today, without autofill

**Data model:** add a fifth entry type alongside the existing ones in `src/types.ts`:

```ts
export type PasskeyFields = {
  type: "passkey";
  name: string;          // defaults to rpId
  rpId: string;
  username: string;      // userName
  userDisplayName?: string;
  credentialId: string;  // base64url
  userHandle: string;    // base64url
  privateKey: string;    // base64url PKCS#8 — secret, masked like a password
  signCount?: number;
  notes?: string;
};
```

Another option is an optional `passkeys?: PasskeyFields[]` on password entries, which matches how Bitwarden and CXF attach a passkey to a login. A separate type is simpler for the list UI. An array on the login lets one entry carry both the password and the passkey for a site. A later ticket should decide this.

**Crypto:** no change needed. Private keys sit inside the existing AES-256-GCM + scrypt payload in `src/vault.ts`, like passwords do. Rules to keep: always mask the key in the UI, never copy it to the clipboard, and never write it to logs. `normalizeEntry` needs a branch for the new type, and plaintext export, backup and restore pick it up automatically.

**Import sources (offline, file-based):**

- **Bitwarden unencrypted JSON** includes passkeys as `login.fido2Credentials[]` (keyValue, rpId, credentialId, userHandle, counter and more). `parseBitwardenJson` in `src/importers/import.ts` already reads that file format but **silently drops passkeys today**. Even without passkey support, a short "N passkeys were not imported" line in the import summary would be a cheap, honest improvement.
- **FIDO CXF** (Credential Exchange Format v1.0, a proposed standard with errata dated March 2026) defines a `passkey` credential with `credentialId`, `rpId`, `username`, `userDisplayName`, `userHandle` and `key` (base64url PKCS#8). Exporters move CXF mostly over **CXP**, an OS-mediated app-to-app handoff (iOS 26 and macOS 26 `ASCredentialImportManager`/export APIs, and Android through Play Services since mid-2026). Receiving through CXP requires being a credential provider app (path B). File-based CXF export is less common. A CXF parser is cheap because the format is plain JSON with base64url fields, but the main way of moving CXF today only reaches native providers.
- Passkeys with a hidden (non-zero) sign counter can't be moved through CXP. Bitwarden documents this limit.

**Is storage alone useful?** A little. It gives an offline, encrypted backup and an escape route for passkeys held in another manager. Wardrune's export could also write them back out later. But a Wardrune passkey can't sign you in to anything until path A or B exists. Copying a private key out doesn't revoke it at the source, so users end up with two live copies. That's the normal behavior of a synced passkey, but the UI should state it. On balance: worth building only together with path A, or as the first slice of it, not as a standalone feature.

## 4. Recommendation

1. **TIM-131 first.** The local IPC channel to the unlocked TUI, the native messaging host, an MV3 extension and an approval prompt carry most of the risk and the work. Passwords make the simpler first customer.
2. **Then passkeys over the same channel:** data model and Bitwarden/CXF file import, then `get` (sign-in), then `create` (registration). Signing in Node, with keys never leaving the TUI process.
3. **Defer the macOS Credential Provider extension** (path B) until it's clear whether system-wide autofill and CXP import from Apple Passwords are worth 2–3 weeks of Swift, signing and sandbox work. If it's built, reuse the same socket and don't port the vault crypto to Swift.

Rough total for a usable Chrome passkey flow after TIM-131 lands: **1.5–2 weeks** (about 2–3 days for storage and import, 3–5 days for assertion, about 3 days for registration, plus tests).

## Suggested follow-up tickets (not created)

1. **Local IPC to the unlocked session.** A Unix socket in the vault dir and a TUI approval prompt. This is a prerequisite for TIM-131 and could be folded into it.
2. **Passkey entry type and import.** `PasskeyFields`, masked display, Bitwarden `fido2Credentials` and CXF JSON import, and round-trip through export and backup.
3. **Report skipped passkeys in import summary.** A quick fix: Bitwarden import currently drops passkeys silently.
4. **WebAuthn `get` via browser extension.** Assertion signing with ES256 in Node, rpId matching, fallback to the browser.
5. **WebAuthn `create` via browser extension.** Registration with `"none"` attestation, BE=BS=1, counter 0.
6. **Spike: macOS Credential Provider extension.** Passkeys plus CXP import, hosted in the existing `apple/` Mac app.

## Sources

- FIDO Alliance, [Credential Exchange Format v1.0 (proposed standard)](https://fidoalliance.org/specs/cx/cxf-v1.0-ps-20250814.html) and [errata, March 2026](https://fidoalliance.org/specs/cx/cxf-v1.0-ps-errata-20260309.pdf)
- Bitwarden, [Security vendors join forces to make passkeys more portable](https://bitwarden.com/de-de/blog/security-vendors-join-forces-to-make-passkeys-more-portable-for-everyone/) (CXP on iOS 26 and Android, hidden-counter limit)
- Apple, [ASCredentialProviderViewController](https://developer.apple.com/tutorials/data/documentation/authenticationservices/ascredentialproviderviewcontroller.md), [Apple Platform Security: credential providers](https://support.apple.com/guide/security/sec6319ac7b9/web)
- Apple Developer Forums: [macOS provider passkeys not offered](https://developer.apple.com/forums/thread/745605), [BE/BS must be 1](https://developer.apple.com/forums/thread/813844), [AAGUID zeroed](https://developer.apple.com/forums/thread/814547)
- W3C, [Web Authentication Level 3](https://www.w3.org/TR/webauthn-3/)
