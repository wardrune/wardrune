# Contributing

Thanks for helping. Wardrune is a local, offline password manager. No change may send vault data, or any plaintext secret, off the machine.

## Before you start

- Open an issue first for anything larger than a small fix, so we can agree on the approach.
- Security problems go through [SECURITY.md](SECURITY.md), never a public issue or PR.

## Development

Node 22+. See [AGENTS.md](AGENTS.md) for the layout and conventions.

```bash
npm ci
npm run ci   # lint + typecheck + test, the same as GitHub Actions
```

With [just](https://github.com/casey/just) installed, `just` lists short versions of these (`just ci`, `just dev`, `just fix`, …).

Tests that touch the vault set `WARDRUNE_HOME` to a temp dir. Never commit a real vault, backup or plaintext export.

For the iPhone app, put your bundle ID in `apple/Local.xcconfig` (see [docs/iphone.md](docs/iphone.md)).

## Pull requests

- Keep each PR to one change, with tests.
- Don't change the vault's cipher or KDF parameters without an issue and review first.
- The first time you open a PR, the CLA check asks you to sign the [Contributor License Agreement](CLA.md) by posting a comment. It keeps your copyright and lets the project offer paid editions alongside the AGPL core.

## License

By contributing, you agree your work is licensed under the [GNU AGPL v3.0](LICENSE), and under the terms of the [CLA](CLA.md).
