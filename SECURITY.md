# Security policy

Wardrune stores secrets, so we take reports seriously.

## Reporting a vulnerability

Report it privately through GitHub: on this repository's **Security** tab, choose **Report a vulnerability**. Please don't open a public issue or PR. If that option isn't there, open an issue that only asks for a private contact, with no details.

Include what you found, how to reproduce it, and the version or commit. We aim to reply within 7 days and will credit you in the fix unless you'd rather we didn't.

## Scope

In scope: vault encryption and file handling, unlock factors (keyfile, YubiKey), the browser fill socket, native messaging host and extension, the iPhone QR transfer, and anything that could expose a secret or the master password.

Out of scope: attacks that need an already-compromised machine or an unlocked, unattended session.
