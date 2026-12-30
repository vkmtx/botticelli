<p align="center"><img src="assets/brand/emblem.jpg" width="420" alt="botticelli emblem: a scallop shell whose ribs are picture strips"></p>

<h1 align="center">botticelli</h1>

<p align="center"><em>Ex multis pulcherrima</em>: out of many, the most beautiful.</p>

botticelli is a visual reference engine for AI agents, delivered as an MCP server. An agent searches Pinterest or opens an Are.na channel, drops the noise (template shops, low-res thumbnails, reposts), sees the survivors on one numbered contact sheet, saves the picks with their origin and palette, and builds a moodboard.

## v0.6.0 is out

Three lines install it. You need Node 22.19 or newer.

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz
npm install -g ./botticelli-0.6.0.tgz
claude mcp add -s project botticelli -- botticelli
```

The full steps, Windows included, are in [Install](./install.md). The npm package is not published yet.

> **Status:** the Pinterest adapter, the pipeline, the library and the MCP server (fifteen tools) work and are tested, and an optional Pinterest [login](./login.md) is built. The Hunter repairs a broken Pinterest endpoint by itself, and the `health` tool checks every Capability ([Resilience](./resilience.md#hunter-and-health)). Are.na channels and blocks (M6) are built and ship with the next release; its search and the npm package (M7) come after. See the [Roadmap](./roadmap.md).

<p align="center"><img src="assets/examples/sheet.jpg" width="760" alt="A contact sheet: search results as numbered thumbnails in one grid"></p>

<p align="center"><sub>A real contact sheet. The agent looks at this one image, then picks by number.</sub></p>

## Start here, by role

| You are… | Start with | Then |
|---|---|---|
| **Using it** | [Install](./install.md), then [Getting started](./getting-started.md) | [Tools](./tools.md), [Recipes](./recipes.md), [FAQ](./faq.md), [Troubleshooting](./troubleshooting.md) |
| **Understanding it** | [Sources](./sources.md) and [Library and moodboards](./library-and-moodboards.md) | [Configuration](./configuration.md), [Login](./login.md), [Resilience](./resilience.md), [Privacy and terms](./privacy-and-terms.md), [Glossary](./glossary.md) |
| **Contributing** | [Architecture](./architecture.md) and [Contributing](../CONTRIBUTING.md) | [Writing a Source](./writing-a-source.md), [Decisions](./decisions.md), [Releasing](./releasing.md) |

Also: [Roadmap](./roadmap.md), [Changelog](../CHANGELOG.md), [Security](../SECURITY.md), [Support](../SUPPORT.md), [Visual identity](./brand.md), [Code of conduct](../CODE_OF_CONDUCT.md) and the domain terms in [CONTEXT](../CONTEXT.md). The reasons behind big choices are in [Decisions](./decisions.md).

<p align="center"><img src="assets/plates/roadmap.jpg" width="760" alt="Charta Itineris: the roadmap as a Renaissance star chart, with milestones as medallions on the zodiac band"></p>

<!-- repo-only:start -->
## How this page is used

This file is the single source of the wiki home: `npm run wiki:sync` publishes it as the `Home` page, so edit it here and never in the wiki. The wiki sidebar and footer live in [`docs/wiki/`](./wiki/).

- `npm run wiki:sync -- <path to a clone of botticelli.wiki.git>` mirrors `docs/` into the wiki clone. Pages in `docs/pt-BR/` become `<Page>-pt-BR`, ADRs become `ADR-NNNN-<Slug>`, images in `docs/assets/` are copied into the wiki's `assets/`.
- `npm run wiki:check` writes nothing. It checks that every link reaches a page and every `#anchor` a heading, and it warns about English user pages with no Portuguese pair. Add `-- --allow-missing` while pages are still being written.
- Text between `repo-only` comment markers (this section) is left out of the wiki.
<!-- repo-only:end -->
