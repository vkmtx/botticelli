<p align="center"><img src="./docs/assets/brand/banner.jpg" alt="botticelli: a Renaissance star chart with a figure rising on a scallop shell, the west wind, the three Graces and Hermes" width="820"></p>

<p align="center">
  <a href="https://github.com/vkmtx/botticelli/actions/workflows/ci.yml?query=branch%3Adev"><img src="https://github.com/vkmtx/botticelli/actions/workflows/ci.yml/badge.svg?branch=dev" alt="CI"></a>
  <a href="https://github.com/vkmtx/botticelli/actions/workflows/codeql.yml?query=branch%3Adev"><img src="https://github.com/vkmtx/botticelli/actions/workflows/codeql.yml/badge.svg?branch=dev" alt="CodeQL"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/vkmtx/botticelli"><img src="https://api.scorecard.dev/projects/github.com/vkmtx/botticelli/badge" alt="OpenSSF Scorecard"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
  <a href="https://github.com/vkmtx/botticelli/releases"><img src="https://img.shields.io/github/v/release/vkmtx/botticelli?include_prereleases" alt="Latest release"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D22.19-339933" alt="Node.js >=22.19"></a>
</p>

<div align="center">

English · [Português](README.pt-BR.md)

</div>

# botticelli

Visual reference engine for AI agents, as an MCP server. Dig through Pinterest and Are.na channels, drop the noise (template shops, low-res thumbnails, reposts), look at the survivors on one numbered contact sheet, save the picks with their origin and palette, and build a moodboard.

> **Status:** under construction. v0.6.0 is released on GitHub; the npm package is not published yet. See the [milestones](https://github.com/vkmtx/botticelli/issues).

## What works today

The MCP server works. It has fifteen tools: `search`, `look`, `related`, `collection`, `visual_search`, `get`, `save`, `remove`, `moodboard`, `library`, `palette`, `frames`, `health`, `login` and `logout`. Pinterest works logged out. [Are.na](./docs/sources.md#arena) channels and blocks open with no account (built, in the next release). When Pinterest renames a resource, the [Hunter](./docs/resilience.md#hunter-and-health) finds the new one by itself. An optional [login](./docs/login.md), through `botticelli login pinterest` or the `login` tool, gives real pin ids and turns on `visual_search`. Install the [v0.6.0 release](https://github.com/vkmtx/botticelli/releases/tag/v0.6.0) by downloading `botticelli-0.6.0.tgz` and running `npm install -g ./botticelli-0.6.0.tgz`, then `claude mcp add -s project botticelli -- botticelli`. See [Getting started](./docs/getting-started.md#install-as-an-mcp-server). The npm package is not published yet.

<p align="center"><a href="./docs/roadmap.md"><img src="./docs/assets/plates/roadmap.jpg" width="820" alt="Roadmap as a star chart. Done: M0 foundation, M1 Pinterest adapter, M2 pipeline, M3a library and cache, M3b MCP server, M4 hunter and health, M5 login. Next: M6 Are.na. Planned: M7 first release. Later: Cosmos and more."></a></p>

<details>
<summary>The same, as text</summary>

| Milestone | What it delivers | Status |
|---|---|---|
| M0 Foundation | Toolchain, CI, domain types, the `Source` interface, ADRs | built |
| M1 Pinterest adapter ([#1](https://github.com/vkmtx/botticelli/issues/1)) | Search, related, boards, pin details, `pin.it`, cursors, endpoint registry with failover | built |
| M2 Pipeline ([#2](https://github.com/vkmtx/botticelli/issues/2)) | Filters, dedupe, palette, numbered sheet, rank | built |
| M3a Library and cache ([#3](https://github.com/vkmtx/botticelli/issues/3)) | Saved refs with sidecars, path safety, disk cache | built |
| M3b MCP server ([#4](https://github.com/vkmtx/botticelli/issues/4)) | Eight tools, session handles, config file, moodboard page | built |
| M4 Hunter and health ([#5](https://github.com/vkmtx/botticelli/issues/5)) | Self-repair when Pinterest changes | built |
| M5 Login ([#6](https://github.com/vkmtx/botticelli/issues/6)) | Optional cookie-file session, real pin ids, `visual_search` | built |
| M6 Are.na ([#7](https://github.com/vkmtx/botticelli/issues/7)) | A second source: channels and blocks, then search with a Premium account | channels and blocks built, search planned |
| M7 Release ([#8](https://github.com/vkmtx/botticelli/issues/8)) | `npm` package, install guide | planned |

</details>

See the [roadmap](./docs/roadmap.md) for the full picture.

## Documentation

Start at [docs/README.md](./docs/README.md). The guides:

- [Getting started](./docs/getting-started.md) and [Architecture](./docs/architecture.md)
- [Tools](./docs/tools.md), [Sources](./docs/sources.md) and [Library and moodboards](./docs/library-and-moodboards.md)
- [Resilience](./docs/resilience.md), [Login](./docs/login.md) and [Configuration](./docs/configuration.md)
- [Privacy and terms](./docs/privacy-and-terms.md), [Glossary](./docs/glossary.md) and [Roadmap](./docs/roadmap.md)

The same guides are mirrored in the [wiki](https://github.com/vkmtx/botticelli/wiki).

Also:

- Domain language: [CONTEXT.md](./CONTEXT.md)
- Decisions: [docs/adr](./docs/adr)
- Visual identity: [docs/brand.md](./docs/brand.md)
- Contributing: [CONTRIBUTING.md](./CONTRIBUTING.md). Security: [SECURITY.md](./SECURITY.md). Changes: [CHANGELOG.md](./CHANGELOG.md)

## Notice

Not affiliated with Pinterest. Downloaded images are for reference only. Respect the creators.

## License

[MIT](./LICENSE)
