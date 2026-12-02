# Support

Need help with botticelli? Start here.

## Where to ask

Open a [GitHub issue](https://github.com/vkmtx/botticelli/issues/new/choose) and pick the template that fits:

| Template | Use it when |
|---|---|
| Bug report | Something does not work as documented |
| Source broken | Pinterest (or another source) stopped answering or returns wrong results |
| Feature request | You want botticelli to do something it does not do today |

For a question that none of the templates fit, open a blank issue and say what you tried. GitHub Discussions are off, so issues are the only channel.

Before you open one, read the [documentation](./docs/README.md). [Resilience](./docs/resilience.md) covers a source that stopped answering, and [Configuration](./docs/configuration.md) covers the settings.

## What to include

- The botticelli version, your Node.js version and your operating system.
- What you did, what you expected and what you got.
- The exact error message or tool answer.
- The agent harness you use (for example Claude Code), if the problem shows up through MCP.
- For a broken source: the date, the Capability that failed (`search`, `related`, `collection`, `get`) and the error text.

Never paste cookies, tokens or account data. Use a placeholder.

## Security issues

Do not open a public issue for a vulnerability. Report it privately through a [GitHub Security Advisory](https://github.com/vkmtx/botticelli/security/advisories/new). See [SECURITY.md](./SECURITY.md).

## Contributing

Want to fix it yourself? See [CONTRIBUTING.md](./CONTRIBUTING.md).
