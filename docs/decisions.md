<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Decisions

> **Status:** built (M0). Seven decisions are recorded: seven accepted. A tradeoff written in an ADR is by design.

## In one minute

An ADR (architecture decision record) is a short file in `docs/adr/` that says what was decided, why, and what it costs. This page lists them. Read the ADR before you change the code it governs. Change a decision with a new ADR, not with a quiet code change.

## Index

| No. | Title | Status | Decision | File |
|---|---|---|---|---|
| 0001 | One adapter per source behind a common `Source` interface | accepted (2026-12-02) | Every source is an adapter in `src/sources/<id>/` that implements `Source` and returns `Ref`s. The pipeline, the Library and the server only see `Ref`s and `Source`s | [0001-source-adapters.md](./adr/0001-source-adapters.md) |
| 0002 | Pinterest is read through its web endpoints, not the official API | accepted (2026-12-02) | Use the web resources at a modest request rate with ads filtered out, design resilience in from the start, and keep downloads for reference only with their origin in a Sidecar | [0002-scraping-and-terms.md](./adr/0002-scraping-and-terms.md) |
| 0003 | No native dependencies | accepted (2026-12-02) | Decode and encode images in pure JS (`jpeg-js`, `pngjs`). `playwright-core` is optional, loaded lazily, and never downloads a browser on install | [0003-no-native-deps.md](./adr/0003-no-native-deps.md) |
| 0004 | Login is optional and opt-in, through a cookie file | accepted (2026-12-02) | Anonymous by default. A session is used when a cookie file is at the default path or `BOTTICELLI_PINTEREST_COOKIE_FILE` points to one; group and others cannot read it. The cookie never appears in logs, errors or tool output. Amended by 0006, and on 2026-12-28: a refused new file keeps a login that works, and a `200` given as logged out can end one | [0004-optional-login.md](./adr/0004-optional-login.md) |
| 0005 | ffmpeg, as an optional external binary, shows the frames of a video | accepted (2026-12-04) | `frames` runs the `ffmpeg` found on `PATH` or at `BOTTICELLI_FFMPEG`. It reads only a local temp file that the Source downloaded, and every other tool works without it | [0005-ffmpeg-for-frames.md](./adr/0005-ffmpeg-for-frames.md) |
| 0006 | Interactive login opens a browser window, and the cookie never passes through the chat | accepted (2026-12-06) | A `login` tool and a `botticelli login` command open a visible Chromium. botticelli writes the cookie file itself at `0600`, at a default path whose presence turns login on. Expiry is announced, never acted on; what counts as a refused login is in 0004. Slice 1 built (#49); the browser window is built (#50) | [0006-interactive-login.md](./adr/0006-interactive-login.md) |
| 0007 | A saved image stands for its Ref | accepted (2026-12-28) | `look` asks the Source first and shows the saved image only when that fails. A save to another Board copies the saved image, and `palette` falls back to the Sidecar. Same path checks and decode limits. The one exception to "never on originals" in 0003 | [0007-saved-images-stand-for-their-refs.md](./adr/0007-saved-images-stand-for-their-refs.md) |

Where each one shows up:

- 0001: [Architecture](./architecture.md#the-source-interface) and [Writing a Source](./writing-a-source.md).
- 0002: [Privacy and terms](./privacy-and-terms.md) and [Resilience](./resilience.md).
- 0003: [Architecture](./architecture.md#the-pipeline) (the pipeline works on thumbnails).
- 0004: [Login](./login.md). The login is built (M5, #6) and was probed live on 2026-12-05.
- 0005: [Tools](./tools.md#frames) (the `frames` tool and its ffmpeg requirement).
- 0006: [Login](./login.md) (default cookie file, `logout`, expiry notice) and [Tools](./tools.md#logout).
- 0007: [Library and moodboards](./library-and-moodboards.md#using-a-saved-ref-again).

## How to write an ADR

Write one when a decision is hard to reverse, or when others will ask why. A new Source that decides something (how it logs in, what it is allowed to read) is a good case.

1. Take the next number. The file is `docs/adr/NNNN-short-title.md`, numbered in order, with a short lower-case title.
2. Use this shape. It is the shape of the ADRs above:

```md
# NNNN. Title in one line, as a statement

Status: accepted (YYYY-MM-DD)

## Context
What forced the decision. The facts, the constraint, what was measured and when.

## Decision
- What we do. One point per rule.
- Say what we do not do, when that is the part people will ask about.

## Consequences
- What gets easier, and what gets harder or slower.
- What the tests, the docs or the code must now do.
```

3. Keep it short. The existing ADRs are under 30 lines each. Use the terms of [CONTEXT.md](../CONTEXT.md) exactly.
4. Add a row to the table above, in the same pull request. Link the ADR from the doc page and the code comment that depend on it.
5. To change a decision, write a new ADR that supersedes the old one. Change the old file's `Status:` line to `superseded by NNNN (YYYY-MM-DD)` and leave the rest of it as it was. No ADR has been superseded yet.
6. Commit it with the scope `docs`, for example `docs(docs): add ADR 0008 for the Are.na token`.

The rules for ADRs are also in [CONTRIBUTING.md](../CONTRIBUTING.md#architecture-decisions-adrs).

## Troubleshooting / FAQ

**Can I argue with an ADR?** Yes. Open an issue with the new facts. If the decision changes, it changes through a new ADR.

**Is a code comment enough for a decision?** Not when others will ask about it. A comment says what the code does. An ADR says why the choice was made and what it costs.
