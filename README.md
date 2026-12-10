# Wardrune

A local, encrypted password manager for your terminal. One vault file sealed with AES-256-GCM and scrypt. No account, no server, no sync service.

**Docs: [wardrune.github.io/wardrune](https://wardrune.github.io/wardrune/)**

- Keyfile and YubiKey second factor
- Browser fill in Chrome, Chromium and Brave, approved with a keypress in the terminal
- Send passwords to the iPhone app over local Wi-Fi, with iOS AutoFill
- Import from Bitwarden, 1Password, KeePass, browsers and CSV
- Encrypted backups, automatic or by hand
- [Agent Broker](docs/agent-broker.md): AI agents call APIs with tokens they never see, plus a leak scan for secrets in agent transcripts

## Wardrune in action

![Terminal demo of filtering a sample vault for a mail login, opening it with the password masked, and locking the vault](docs/assets/demos/browse-vault.gif)

See how to [add a login](docs/getting-started.md#add-a-login) or [preview an import](docs/import.md#preview).

## Quick start

Node.js 22+, macOS, Linux or Windows (experimental). Homebrew is macOS and Linux only; on Windows use npm.

```bash
npm install -g wardrune      # or: brew install wardrune/tap/wardrune
wardrune
```

To verify a release or build from source, see [Getting started](docs/getting-started.md#install).

## Documentation

The site is built from [`docs/`](docs/), so these read fine on GitHub too:

- [Getting started](docs/getting-started.md) · [Configuration](docs/configuration.md) · [CLI](docs/cli.md) · [Keyboard shortcuts](docs/shortcuts.md)
- [Import and export](docs/import.md) · [Backup and restore](docs/backup.md) · [Keyfile and YubiKey](docs/second-factor.md)
- [Browser fill](docs/browser-fill.md) · [iPhone](docs/iphone.md) · [Agent Broker](docs/agent-broker.md)
- [Security model](docs/security.md) · [Roadmap](docs/roadmap.md)

## License

Wardrune is open source under the [GNU AGPL v3.0](LICENSE). Contributions need a signed [CLA](CLA.md); see [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).
