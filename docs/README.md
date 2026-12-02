<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Documentation

> **Status:** built for M0 to M3b, planned for the rest. Each page says which parts exist.

## In one minute

botticelli is an MCP server that gives AI agents a visual reference engine. It lets an AI agent dig through visual references, throw away the noise, look at what is left on one numbered picture, and save the good ones with where they came from. Today the MCP server works, with eight tools. You install it from a clone. The hunter and the `health` tool are the next milestone. Start with [Getting started](./getting-started.md) if you want to run something, or [Architecture](./architecture.md) if you want to see how the parts fit.

| Guide | What it covers |
|---|---|
| [Getting started](./getting-started.md) | Requirements, build and test, install as an MCP server |
| [Architecture](./architecture.md) | Modules, the `Source` interface, how a search flows, resilience layers |
| [Tools](./tools.md) | The MCP tools: parameters, example calls, results |
| [Sources](./sources.md) | What each source can do, logged out and logged in |
| [Library and moodboards](./library-and-moodboards.md) | Saved refs on disk, sidecars, path safety, the cache, moodboards |
| [Resilience](./resilience.md) | Endpoint registry, failover rules, shape-based extraction, hunter and health |
| [Login](./login.md) | The optional Pinterest session (planned) |
| [Configuration](./configuration.md) | Every environment variable and the project config file |
| [Privacy and terms](./privacy-and-terms.md) | What is sent where, Pinterest's terms, reference use |
| [Glossary](./glossary.md) | Every domain term, with an example |
| [Roadmap](./roadmap.md) | Milestones M0 to M9, their issues and status |
| [Visual identity](./brand.md) | The mark, palette, type and plates |

Other places to read:

- [CONTEXT.md](../CONTEXT.md): the domain terms used in every page.
- [Decisions (ADRs)](./adr/0001-source-adapters.md): why things are the way they are.
- [CONTRIBUTING.md](../CONTRIBUTING.md): how to work on the code.
- [SECURITY.md](../SECURITY.md) and [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).
- [CHANGELOG.md](../CHANGELOG.md).
- [Wiki](https://github.com/vkmtx/botticelli/wiki).
