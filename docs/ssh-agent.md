---
title: SSH agent
description: Let git, ssh or an AI agent sign with an SSH key that never leaves Wardrune.
---

The running TUI is an SSH agent. Point `SSH_AUTH_SOCK` at it and `git push`, `ssh` and commit signing work with a key stored in the vault. The private key never leaves Wardrune: programs get public keys and signatures, and every signature needs your approval in the terminal or a lease you granted earlier.

Works on macOS and Linux, not on Windows.

## Setup

1. Add any entry (a note works), give it the tag `ssh-agent`, and attach the private key file (open the entry, **Tab** › attachments). Ed25519 and RSA keys work, in OpenSSH (`id_ed25519`) or PEM form. The key must not have a passphrase; the vault already encrypts it. To remove one from an existing copy: `ssh-keygen -p -N "" -f copy_of_key`. Then delete the file on disk.
2. In the shell (or the AI agent's environment) that should use it:

   ```bash
   export SSH_AUTH_SOCK=~/.wardrune/ssh-agent.sock   # $WARDRUNE_HOME/ssh-agent.sock if you set it
   ssh-add -L                                        # lists the tagged keys while Wardrune is unlocked
   ```

3. Use ssh or git as usual. Wardrune shows **SSH signature** with the entry name and what is being signed, for example `log in as git` or `sign git data`.

To use it for only some hosts, leave `SSH_AUTH_SOCK` alone and add to `~/.ssh/config`:

```
Host github.com
  IdentityAgent ~/.wardrune/ssh-agent.sock
```

## Git

- **Push and pull over SSH** need nothing more than the setup above.
- **Signing commits** with the same key:

  ```bash
  git config --global gpg.format ssh
  git config --global user.signingkey "$(SSH_AUTH_SOCK=~/.wardrune/ssh-agent.sock ssh-add -L | head -1)"
  git config --global commit.gpgsign true
  ```

  The prompt reads `sign git data` for each commit. A lease saves approving every commit in a rebase.

## Approval and leases

The prompt is the same one the [Agent Broker](agent-broker.md) uses. Pick **This request only**, a lease (15 minutes or 1 hour) or deny with Esc. SSH clients can't be told apart, so an SSH lease covers that key for any program that can reach the socket until it ends or Wardrune locks. Only one prompt shows at a time, so a signature asked for while an Agent Broker prompt is open is refused at once. A deny pauses SSH prompts for 10 s; a prompt open for 30 s with no answer is refused.

Each signature is logged in **Agent activity** as `SSH <what it signed>` with `signed`, `denied` or `no answer`. The log never holds keys or signed data.

## What it does and doesn't do

- Serves only listing keys and signing. Adding, removing and locking keys (`ssh-add <file>`, `ssh-add -D`, `ssh-add -x`) and protocol extensions are refused.
- Lists and signs only while unlocked. Locking (or idle lock) answers any open prompt with a refusal, ends leases, and from then on the agent lists no keys.
- The socket is `0600` in the `0700` vault folder, and exists while the TUI runs.
- RSA signatures use SHA-256 or SHA-512; SHA-1 (`ssh-rsa`) requests are refused, as current OpenSSH no longer sends them.
- The prompt shows the user name for a login but not the host. A program that can reach the socket can ask for any signature, so read the prompt before approving and prefer short leases.
- Passphrase-protected keys and ECDSA keys are not listed yet.
