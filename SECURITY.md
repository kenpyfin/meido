# Security Policy

## Supported versions

Security fixes land on the latest release line published at
[GitHub Releases](https://github.com/kenpyfin/meido/releases). Please upgrade before
reporting an issue that may already be fixed.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security reports that could expose
operators to risk.

Email **kenpyfin** via the contact listed on [https://meido.app](https://meido.app),
or open a private [GitHub security advisory](https://github.com/kenpyfin/meido/security/advisories/new)
if that path is available on the repository.

Include:

- Meido version (`meido --version` or the release tag)
- OS and how you run Meido (local binary, login service)
- Steps to reproduce, or a minimal proof of impact
- Whether secrets, the vault, or network-facing auth are involved

We will acknowledge receipt when we can and work on a fix before any public disclosure.

## Operator notes

- Keep API keys and tokens in `.env` (or `MEIDO_CONFIG`). Do not commit `.env`.
- Secrets stay masked in the web UI. Leave a secret field blank to keep the saved value.
- If you bind the web UI beyond localhost, set `WEB_AUTH_TOKEN`. Prefer LAN-only bind
  addresses you trust.
- Tool use is authorized on the server. Persona path scopes and vault SOPs are part of
  the safety model — do not disable them for convenience on a shared machine.
