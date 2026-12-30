<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Roadmap

![Charta Itineris: the roadmap as a Renaissance star chart, with milestones as medallions on the zodiac band](assets/plates/roadmap.jpg)

> **Status:** M0, M1, M2, M3a, M3b, M4 and M5 are done. M9 is done and M8 is in progress. v0.6.0 is released. M6 is half done: channels and blocks work, search is left. The rest is planned. Dates are not promised.

## In one minute

botticelli is built in small milestones, each one a pull request into `dev`. The foundation, the Pinterest adapter, the pipeline, the library and the MCP server are done. The optional login (M5) is done too, and so are the Hunter and the `health` tool (M4), so the tool repairs itself when Pinterest renames a resource. The server has fifteen tools, and an agent can use them today. Are.na (M6) opens channels and blocks; its search is left. Then comes the npm package (M7). v0.6.0 is already on GitHub.

## Reading the chart

The chart above is the roadmap. Each medallion on the gold band is a milestone, read from left to right:

- **Gold** (*perfecta*): done.
- **Vermilion ring** (*proxima*): next.
- **Dashed** (*futura*): planned.

The dotted trail toward the sun is what comes after v1. M8 (documentation) and M9 (visual identity) run alongside every milestone, so they are not stations on the band.

The chart is rendered from `scripts/roadmap/milestones.json`. When a milestone changes status, edit that file and run `python3 scripts/roadmap/render.py --font <path to Cinzel.ttf>` (needs ImageMagick 7). The steps are in [Releasing](./releasing.md#9-redraw-the-roadmap-chart).

## Milestones

| Milestone | Issue | Status | What it delivers |
|---|---|---|---|
| **M0** Foundation | no issue (done in the first commits) | done | Toolchain, CI, `CONTEXT.md`, ADRs 0001 to 0004, `core/` types, the `Source` interface |
| **M1** Pinterest adapter | [#1](https://github.com/vkmtx/botticelli/issues/1) | done | Transport, session, endpoint registry with failover, shape-based extraction, `search`, `related`, `collection`, `get`, `pin.it`, cursors |
| **M2** Pipeline | [#2](https://github.com/vkmtx/botticelli/issues/2) | done | Filters, dedupe by dhash, palette, numbered contact sheet, rank. Pure JS |
| **M3a** Library and cache | [#3](https://github.com/vkmtx/botticelli/issues/3) | done | Library store with sidecars and `index.json`, path confinement, disk cache |
| **M3b** MCP server | [#4](https://github.com/vkmtx/botticelli/issues/4) | done | Eight tools (`search`, `look`, `related`, `collection`, `get`, `palette`, `save`, `moodboard`), session handles, the config file, `moodboard.html`. `frames` (v0.2.0), `visual_search` (M5) and `health` (M4) came after |
| **M4** Hunter and health | [#5](https://github.com/vkmtx/botticelli/issues/5) | done | The Hunter: headless-browser endpoint discovery when every Candidate fails, validated without the browser and saved. The `health` tool checks every Capability ([Resilience](./resilience.md#hunter-and-health)). `BOTTICELLI_HUNTER=off` turns it off |
| **M5** Optional login | [#6](https://github.com/vkmtx/botticelli/issues/6) | done | Cookie-file session (`BOTTICELLI_PINTEREST_COOKIE_FILE`), real pin ids in `search` so `related` chains, and the `visual_search` tool (a pin plus an optional crop). Probed live on 2026-12-05. Private boards: not tested ([Login](./login.md)) |
| **M6** Are.na adapter | [#7](https://github.com/vkmtx/botticelli/issues/7) | in progress | The v3 API. Channels (`collection`) and blocks (`get`) are built and need no token, with `search` reported off. `search` is left: it needs a token of a Premium account. No bulk collection ([Sources](./sources.md#arena)) |
| **M7** Release v1 | [#8](https://github.com/vkmtx/botticelli/issues/8) | planned | `npm publish botticelli` and per-project install. v0.6.0 is already on GitHub as a tarball ([Releasing](./releasing.md)) |
| **M8** Documentation and wiki | [#9](https://github.com/vkmtx/botticelli/issues/9) | in progress | These docs, the wiki, contributing and community files, and a Portuguese README. Every guide has a Portuguese twin in `docs/pt-BR/`. Glossary, Decisions, Roadmap, Brand, Releasing and the repo-root files (CONTRIBUTING, CONTEXT…) stay English only. [#9](https://github.com/vkmtx/botticelli/issues/9) closes with the v1 release, so M8 stays in progress |
| **M9** Visual identity | [#10](https://github.com/vkmtx/botticelli/issues/10) | done | Mark, banner, social preview, palette, plates, moodboard theme |
| Later | not filed | planned | A Cosmos adapter, after v1 |

Order of work: M1, M2 and M3a could run in parallel. M3b needs all three. M4 needs M1. M5 shares the Pinterest adapter with M4 and is done. M6 needs M3b. M7 needs everything. M8 and M9 run alongside.

The npm publish in M7 is confirmed with the owner before it happens.

## Out of scope for v1

- A web interface of its own.
- Generating images.
- An automatic daily health check. It would be an automation. It only enters if the owner asks.
- A Cosmos adapter (later).

## Troubleshooting / FAQ

**Can I use it today?** Yes. Install the v0.6.0 release (or build from a clone) and add it to your agent as an MCP server. The npm package is not published yet. See [Getting started](./getting-started.md#install-as-an-mcp-server).

**Where is the live status?** In the [issues](https://github.com/vkmtx/botticelli/issues). This page is updated when a milestone closes.

**Can I help?** Yes. Read [CONTRIBUTING.md](../CONTRIBUTING.md). A new Source adapter is a good first large contribution.
