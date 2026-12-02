<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Roadmap

![Charta Itineris](assets/plates/roadmap.jpg)

> **Status:** M0, M1, M2 and M3a are done. M3b is next. M8 and M9 are in progress. The rest is planned. Dates are not promised.

## In one minute

botticelli is built in small milestones, each one a pull request into `dev`. The foundation, the Pinterest adapter, the pipeline and the library are done. The next big piece is the MCP server (M3b), because until it exists an agent cannot use any of the rest. After that come the hunter, login, Are.na and the first release.

## Map

```mermaid
flowchart LR
  M0["M0 Foundation<br/>done"] --> M1["M1 Pinterest adapter<br/>done"]
  M0 --> M2["M2 Pipeline<br/>done"]
  M0 --> M3a["M3a Library and cache<br/>done"]
  M1 --> M3b["M3b MCP server<br/>next"]
  M2 --> M3b
  M3a --> M3b
  M1 --> M4["M4 Hunter and health<br/>planned"]
  M4 --> M5["M5 Login<br/>planned"]
  M3b --> M6["M6 Are.na adapter<br/>planned"]
  M3b --> M7["M7 Release v1<br/>planned"]
  M4 --> M7
  M5 --> M7
  M6 --> M7
  M7 --> Later["Later: Cosmos adapter"]
  M8["M8 Documentation<br/>in progress"] -.-> M7
  M9["M9 Visual identity<br/>in progress"] -.-> M8

  classDef done fill:#EFE3C8,stroke:#C49A2C,color:#3A2A1C
  classDef next fill:#EFE3C8,stroke:#B4432E,color:#3A2A1C
  classDef plan fill:#ffffff,stroke:#3A2A1C,color:#3A2A1C,stroke-dasharray: 5 5
  class M0,M1,M2,M3a done
  class M3b,M8,M9 next
  class M4,M5,M6,M7,Later plan
```

## Milestones

| Milestone | Issue | Status | What it delivers |
|---|---|---|---|
| **M0** Foundation | no issue (done in the first commits) | done | Toolchain, CI, `CONTEXT.md`, ADRs 0001 to 0004, `core/` types, the `Source` interface |
| **M1** Pinterest adapter | [#1](https://github.com/vkmtx/botticelli/issues/1) | done | Transport, session, endpoint registry with failover, shape-based extraction, `search`, `related`, `collection`, `get`, `pin.it`, cursors |
| **M2** Pipeline | [#2](https://github.com/vkmtx/botticelli/issues/2) | done | Filters, dedupe by dhash, palette, numbered contact sheet, rank. Pure JS |
| **M3a** Library and cache | [#3](https://github.com/vkmtx/botticelli/issues/3) | done | Library store with sidecars and `index.json`, path confinement, disk cache |
| **M3b** MCP server | [#4](https://github.com/vkmtx/botticelli/issues/4) | next | The ten tools, session handles, `moodboard.html` |
| **M4** Hunter and health | [#5](https://github.com/vkmtx/botticelli/issues/5) | planned | Headless-browser endpoint discovery and the `health` check |
| **M5** Optional login | [#6](https://github.com/vkmtx/botticelli/issues/6) | planned | Cookie-file session, chained related, private boards, a visual-search probe |
| **M6** Are.na adapter | [#7](https://github.com/vkmtx/botticelli/issues/7) | planned | Search, channels and `get` through the v3 API with a token |
| **M7** Release v1 | [#8](https://github.com/vkmtx/botticelli/issues/8) | planned | README in English and Portuguese, `npm publish botticelli`, per-project install |
| **M8** Documentation and wiki | [#9](https://github.com/vkmtx/botticelli/issues/9) | in progress | These docs, the wiki, contributing and community files. Portuguese translations still to come |
| **M9** Visual identity | [#10](https://github.com/vkmtx/botticelli/issues/10) | in progress | Mark, banner, palette, plates |
| Later | not filed | planned | A Cosmos adapter, after v1 |

Order of work: M1, M2 and M3a could run in parallel. M3b needs all three. M4 needs M1. M5 shares the Pinterest adapter with M4. M6 needs M3b. M7 needs everything. M8 and M9 run alongside.

The npm publish in M7 is confirmed with the owner before it happens.

## Out of scope for v1

- A web interface of its own.
- Generating images.
- An automatic daily health check. It would be an automation. It only enters if the owner asks.
- A Cosmos adapter (later).

## Troubleshooting / FAQ

**Can I use it today?** As a library from your own scripts: yes. As an MCP server: not yet. See [Getting started](./getting-started.md).

**Where is the live status?** In the [issues](https://github.com/vkmtx/botticelli/issues). This page is updated when a milestone closes.

**Can I help?** Yes. Read [CONTRIBUTING.md](../CONTRIBUTING.md). A new Source adapter is a good first large contribution.
