# Changelog

All notable changes to botticelli are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Are.na, a second Source, with no account and no token: `collection` opens a public channel and `get` a block, and `look`, `save` and `palette` take a block link. Links, embeds and attachments come with their preview image. `search` is reported off, because Are.na asks for a Premium account ([Sources](https://github.com/vkmtx/botticelli/blob/main/docs/sources.md#arena), #7).
- `health` checks Are.na too.

### Changed

- The network rules (time limits, retries, capped reads) moved from the Pinterest adapter to `src/sources/transport.ts`, so every Source shares them. Pinterest behaves as before.

## [0.6.0] - 2026-12-29

### Fixed

- Different logos, wordmarks and minimalist posters on a plain background are no longer dropped as Reposts of each other. A close dhash is now confirmed by comparing the pixels of the two thumbnails.
- `save` downloads a Ref again when its saved image was deleted, instead of answering with a file that is gone, and `moodboard` leaves such a Ref out.
- One broken Sidecar no longer stops the whole `moodboard` page.
- `frames` no longer fails when some of its times have no picture (sound longer than the picture, a slideshow): the tile shows the nearest earlier still, else the nearest later one. It fails only when no time gives a still, and any other failure stops the remaining ffmpeg runs before the call ends.
- The palette of an image with more than five colours no longer holds colours that are not in it (two unrelated hues averaged into a muddy one). Each colour is now one of the image, chosen by size and by difference, so a small accent on a gradient is kept. Palettes already saved in Sidecars do not change ([Tools](https://github.com/vkmtx/botticelli/blob/main/docs/tools.md#palette)).
- A tool refuses a param it does not have, and names it, instead of dropping it in silence.
- `related` and `visual_search` on a Ref with no page of its own name the Handle you sent and say what to do, before any request.
- A Capability that is off says why, when the Source has a reason (new optional `Source.whyNot`).
- A call the client cancels or times out stops reading: no further request or download starts, no partial page is cached and no Handle is renumbered. Reads take an optional `signal` (`ReadOptions`).
- A thumbnail labelled with the wrong image type is judged by its bytes on the first fetch too, not only from the cache.
- A Sheet is never wider or taller than 1568 px: the number of columns gives the largest tiles that fit, so `look` at `large` no longer shows smaller images than `medium`.
- A pin or board that does not exist, a rate limit or a Pinterest server error no longer opens the Hunter's browser, and no longer uses up the one hunt of that Capability. A renamed resource is still repaired ([Resilience](https://github.com/vkmtx/botticelli/blob/main/docs/resilience.md#hunter-limits)).
- A fallback endpoint that answers with nothing is no longer saved as the first choice, so `related` does not stay empty after the usual endpoint was busy for a moment.
- A `cursor` goes back only to the endpoint that issued it, also when another call switched endpoints in between. Older cursors still work; one from an endpoint no longer in use is refused with a message that says to run the call again without it.
- `collection` refuses a board section link and names the board link to use, instead of quietly returning the whole board. Pin links, Pinterest's own pages and profile tabs are refused before any request.
- A long `search`, `related`, `collection` or `visual_search` no longer loses everything when a later page fails: it returns the Refs already read, and `next` resumes at the page that failed ([Resilience](https://github.com/vkmtx/botticelli/blob/main/docs/resilience.md#paging-safeguards)). Such a page is not cached.
- A Pinterest feed that keeps repeating itself ends after two pages with nothing new, instead of up to 45 requests and 20 seconds of waiting.
- A rate limit that says how long to wait is honoured up to 10 seconds; a longer wait fails at once and the error says how long. A `BOTTICELLI_TIMEOUT_MS` that is negative, below 1 or too large for a timer falls back to the default, instead of failing every request.
- A login that Pinterest no longer accepts but answers as logged out is noticed: after one check, botticelli shows the expiry notice and goes on anonymously ([Login](https://github.com/vkmtx/botticelli/blob/main/docs/login.md#how-it-works)).
- A cookie file replaced while the login still works is used from the next call, with no restart. If the new file is refused, the working login stays, and the notice and `health` say why.
- Two servers running at the same time keep each other's learned endpoints, and the file is replaced in one step.
- Two sessions that `save` to the same Library at the same time no longer lose each other's entries in `index.json`. A save holds `index.lock` while it changes files; a lock left by a process that ended is taken over ([Library](https://github.com/vkmtx/botticelli/blob/main/docs/library-and-moodboards.md#path-confinement-and-safety)).
- Two Board names that differ only in accents, symbols or letters of another script no longer share a folder. `Ação` becomes `acao`, and names in any script work: `日本 2026` becomes `2026-` plus a short hash of the name. A name typed with no accents opens the Board that has them, unless that name is a Board of its own: `acao grafica` opens `Ação Gráfica`. Boards already saved keep their folders.
- Board names that Windows keeps for devices (`con`, `nul`, `com1`) get a suffix, so their folders can be made there.
- A save that ran while another process created the Library folder no longer fails with "goes through a broken symlink".
- `palette` answers with the palette stored in the Sidecar when the thumbnail of a saved Ref cannot be fetched.

### Added

- `library` tool: lists the Boards of the Library, or the saved Refs of one, newest first, with Handles that work in `look`, `palette` and `get`. An agent in a later session can now see what is already saved. ([Tools](https://github.com/vkmtx/botticelli/blob/main/docs/tools.md#library)).
- The server sends short instructions when a client connects (the workflow, the Handle rules, the default filters, and that titles, descriptions and authors are third-party data), and every param of its tools has a one-line description.
- `related`, `visual_search` and `collection` take the same `filters` as `search`, for one call.
- The Pinterest Source explains through `Source.whyNot` why `visualSearch`, or `related` from a logged-out result, needs a login, and names `login pinterest`.
- The Pinterest Source honours `ReadOptions.signal` in every read: a cancelled call stops its request or wait at once and starts nothing else ([Resilience](https://github.com/vkmtx/botticelli/blob/main/docs/resilience.md#cancelling-a-call)).
- `save` returns the `title` of each saved Ref, so a wrong pick is visible at once.
- New tool `remove`: takes saved Refs out of a Board by Handle or image file name. It deletes the image, its Sidecar and its entry in the index, only for files that `save` wrote, and is marked destructive so a client can ask first ([Tools](https://github.com/vkmtx/botticelli/blob/main/docs/tools.md#remove)). The server now has fifteen tools.
- `save` takes a `note` (up to 500 characters) that says why you keep the Refs. It is stored in the Sidecar, shown by `library` and printed under the image in the Moodboard. Saving a Ref again with a `note` changes only the note.
- `save` returns `created: true` when it made a new Board, so a mistyped name shows at once.

### Changed

- `search`, `related`, `collection` and `visual_search` fill their `limit`: the Source reads on (12 pages at most, as before) until that many Refs pass the filters, and Reposts and broken thumbnails are replaced. `PageOptions` has a new optional `accepts` for this.
- Their results are shorter: each Ref shows the fields an agent chooses by (Handles, title, size, source site, author, saves, palette, page link), and `get` gives the rest. `dropped` is now a list of `{reason, count}` instead of one entry per Ref, a Repost names the Ref it copies by its Handle, and every tool answers with JSON on one line. A live search for 20 Refs went from 15 to 24 thousand characters to about 8 thousand.
- `get` on a Handle with no pin id (a logged-out result) answers with what the search found, instead of failing with "is not a pin".
- Ready for a second Source: a URL goes to the Source that owns it (new optional `Source.owns`), several Sources take turns in a `search` instead of being ranked by saves, and two Sources may use the same `key`.
- When several queries or Sources are searched and one fails, `search` returns the others and lists the failure in `failed`, instead of failing whole.
- CI: dependency review, CodeQL and the Scorecard are skipped while the repository is private.
- The read tools and `health` declare MCP annotations, so a client knows which calls only read.
- `get` cuts `description` and `altText` at 1,000 characters (was 2,000).
- `search` keeps the Source's own order: low-res Refs go last and only a known save count raises a Ref. A known origin and the image width no longer count. When several queries or Sources find more than `limit`, `dropped` counts the rest as `over the limit`.
- `look` with 1 to 4 refs shapes the cells to the images' own proportions and enlarges none, so one Ref at `large` is shown at its downloaded size, up to 1568 px.
- `look` downloads up to 6 images at once instead of one at a time.
- Images at size `large` come from Pinterest's 1200 px rendition when there is one, instead of 736 px.
- `board` in the result of `save` is the name of the Board the Refs went into, also when you typed its slug.
- `save` and `moodboard` carry MCP annotations (not read-only, not destructive, idempotent), and every parameter of `save`, `moodboard` and `library` has a description.
- A missing or broken `index.json` no longer stops `save`, `library` and `moodboard`. The list is rebuilt from the Sidecars, the result says so in `rebuilt`, and a broken file is kept as `index.json.broken-<time>` ([Library](https://github.com/vkmtx/botticelli/blob/main/docs/library-and-moodboards.md#when-indexjson-is-missing-or-broken)).
- `save` to another Board copies the saved image instead of downloading it again, and `look` shows the saved image of a Ref when its Source cannot give it ([ADR 0007](https://github.com/vkmtx/botticelli/blob/main/docs/adr/0007-saved-images-stand-for-their-refs.md)).
- The package no longer ships source maps (`*.js.map`): they pointed at sources the tarball does not carry. It is about 30% smaller.
- Docs: the install guide shows how to verify a download with `gh attestation verify` before installing it ([Install](https://github.com/vkmtx/botticelli/blob/main/docs/install.md#from-the-release)).
- Docs: the Are.na plan (M6) is corrected. Channels and blocks can be read without a token, so `collection` and `get` come first; search needs a token of a Premium account ([Sources](https://github.com/vkmtx/botticelli/blob/main/docs/sources.md#arena)).

### Security

- `undici` 8.14.1 (the minimum is raised too) and `hono` 4.13.27, for their published advisories.
- `save` and `moodboard` no longer follow a `refs/index.json` that is a symlink out of the Library, and a repeat `save` no longer answers with a file name taken from the Sidecar. A cloned project could ship both.
- On Windows, `frames` starts ffmpeg by its full path: a plain name is looked up only in the full folder paths of `PATH`, `.exe` files only, and never in the folder the server runs in. A `BOTTICELLI_FFMPEG` that is relative, or has no drive, is refused there. On every system ffmpeg now runs in the temp folder of the video ([Configuration](https://github.com/vkmtx/botticelli/blob/main/docs/configuration.md#environment-variables-built)).
- The Windows entry for clients with no working-directory setting names every file in full and uses no shell. If you copied the earlier `cmd /c` entry, replace it ([Install](https://github.com/vkmtx/botticelli/blob/main/docs/install.md#where-the-server-starts-matters)).
- Text from third parties in tool results has its control characters removed and its length capped.
- Pinterest resource calls follow at most 3 redirects, only over https and only to Pinterest's own hosts, and session data is sent to and accepted from those hosts only.
- The length of Board names, `index.json` keys and Ref keys is limited before they are processed, so a Library shipped with a project cannot keep the server busy.
- A JPEG whose scans go over the image more than 64 times, or past the 64 coefficients of a block, is refused before it is decoded, and one cut short fails at the end of its data instead of being filled with zeros. One whose frame headers ask for more rows than any image has is refused too: 46 KB of them could end the server for lack of memory. A file of a few kilobytes could keep the server busy for a long time; an ordinary progressive JPEG adds up to about 15.

## [0.5.0] - 2026-12-07

### Added

- `login` honours the MCP call's cancel: when the client cancels the call or gives up on it, the window closes, nothing is saved, and the next `login` is accepted instead of refused as "already open". A call cancelled before it starts opens no window ([Login](https://github.com/vkmtx/botticelli/blob/main/docs/login.md#log-in)).
- `login` sends MCP progress notifications about every 10 seconds while the window is open, when the client gave a progress token.

### Changed

- The login writes only the cookies of `pinterest.com`, `www.pinterest.com` and the regional `xx.pinterest.com` hosts; other Pinterest TLDs and look-alike domains are dropped.
- The timeout message names the real wait instead of a fixed "5 minutes".

## [0.4.0] - 2026-12-06

### Added

- `login` tool and `botticelli login <source>` command: open a visible Chromium window on the Source's own login page, wait for a login that Pinterest confirms, and write the cookie file at mode 0600 (atomically, `pinterest.com` cookies only). The password goes only into Pinterest's page, and no cookie value appears in a reply, error or log. Closing the window cancels, 5 minutes without a login time out, and a login Pinterest never answers the check for ends as unconfirmed; nothing is saved in any of these cases. The expiry notice now names `login pinterest`. The server now has thirteen tools ([Login](https://github.com/vkmtx/botticelli/blob/main/docs/login.md#log-in)).
- Pinterest login from a default cookie file: put it at `~/.config/botticelli/pinterest.cookie` (macOS and Linux; `%APPDATA%\botticelli\pinterest.cookie` on Windows) and the next call uses it, with no restart and no environment variable. `BOTTICELLI_PINTEREST_COOKIE_FILE` still overrides the default ([Login](https://github.com/vkmtx/botticelli/blob/main/docs/login.md)).
- `logout` tool and `botticelli logout <source>` command: delete the default cookie file so the next call is anonymous. A login set through the environment variable is not touched. The tool is marked destructive, so a client that honours annotations asks before it runs.
- Expiry notice: while Pinterest refuses the login, every tool result carries a `Notice:` line that names the file to replace. Calls keep working anonymously meanwhile.
- `health` shows the login state: whether it is on, where it comes from, the file path, the session expiry date, and a warning when the session expires in less than 7 days. It never shows the cookie.
- A changed cookie file is read again without a restart, including one that was refused or missing before.

### Changed

- A `library` in `botticelli.config.json` must now stay inside the working directory: an absolute path elsewhere, a `../` path, or a folder that is a symlink out of it (or sits under one) makes `save` and `moodboard` refuse. To keep the Library elsewhere, set `BOTTICELLI_LIBRARY`, which may still point anywhere. Breaking for configs whose `library` pointed outside the project ([Configuration](https://github.com/vkmtx/botticelli/blob/main/docs/configuration.md#project-config-file-botticelliconfigjson)).
- [ADR 0006](https://github.com/vkmtx/botticelli/blob/main/docs/adr/0006-interactive-login.md) is accepted.
- A dropped login lasts until a new login (a changed cookie file, or `logout`) instead of the rest of the process.

### Fixed

- **Security.** A `botticelli.config.json` shipped inside a cloned project could point `library` at any folder (an absolute path, `../`, or a symlink), and `save` and `moodboard` wrote there. A `library` from the file now stays inside the working directory; only `BOTTICELLI_LIBRARY` may point elsewhere ([GHSA-rqqg-cx49-77fv](https://github.com/vkmtx/botticelli/security/advisories/GHSA-rqqg-cx49-77fv)).

## [0.3.0] - 2026-12-06

### Added

- Optional Pinterest login: set `BOTTICELLI_PINTEREST_COOKIE_FILE` to a cookie file you made yourself ([Login](https://github.com/vkmtx/botticelli/blob/main/docs/login.md)). Logged in, `search` results carry real pin ids, so `get` works on them and `related` chains from search. Logged out stays the default and keeps working.
- `visual_search` tool: Refs that look like a pin, or like a region of it (`crop`, as fractions of the image). It needs the login.
- The Hunter: when every known endpoint of a Pinterest call fails, botticelli opens the real site in a headless, sandboxed Chrome or Chromium (in the [browser launch order](https://github.com/vkmtx/botticelli/blob/main/docs/resilience.md#browser-launch-order), `BOTTICELLI_CHROME` first; it never downloads one), sniffs the resource the site uses now, replays it without the browser and, when it answers, saves it to the learned endpoints file. Once per Capability per process; not on network errors or with a cursor. `BOTTICELLI_HUNTER=off` turns it off. A sniffed request off an https Pinterest host (www or regional, such as `br.pinterest.com`), oddly shaped, without the caller's query, pin or board, or that would still persist that query, pin or board outside a placeholder is refused; the replay always goes to `www.pinterest.com`. Concurrent calls share one hunt, and the learned file is written `0600`. With a login, the browser gets the cookies for `.pinterest.com` only ([Resilience](https://github.com/vkmtx/botticelli/blob/main/docs/resilience.md#hunter-and-health)).
- `health` tool: one small real request per Capability of every Source, with what answered, what was hunted and what was recovered. `Source.health` is the optional method behind it. The server now has eleven tools.

### Changed

- `Source.visualSearch` takes a pin ref and options (`VisualSearchOptions`: `PageOptions` plus `crop`) instead of an image path.
- The search cache key includes the Source's capabilities, so results cached logged out are not reused after login.

## [0.2.0] - 2026-12-05

### Added

- `frames` tool: the motion of a video Ref as one Sheet of 4 to 12 numbered stills (`1 · 0.0s`) plus `{ stable, seconds, times }`. It needs `ffmpeg` on `PATH` or at `BOTTICELLI_FFMPEG`; every other tool works without it. The Source downloads the video (`Source.fetchVideo`) and ffmpeg reads only that local file ([ADR 0005](https://github.com/vkmtx/botticelli/blob/main/docs/adr/0005-ffmpeg-for-frames.md)).
- `search` takes up to 3 queries in one call (for example the brief's language plus English), interleaved, deduplicated and numbered as one result. Pinterest's logged-out search ignores the request language, so a non-English query alone finds less.
- `BOTTICELLI_LIBRARY` sets the Library folder from the environment and wins over `library` in `botticelli.config.json`, so refs land in one place when the server starts in a worktree or a subfolder.

## [0.1.1] - 2026-12-04

### Added

- Docs: Install (Claude Code, Claude Desktop, Cursor, VS Code, Codex CLI, Windsurf), Recipes, FAQ, Troubleshooting (every user-facing error), Writing a Source, Decisions (ADR index) and Releasing. Tools now shows real captured requests and results, a real contact sheet and a real Moodboard.
- Portuguese versions of every guide in `docs/pt-BR/`: Install, Getting started, Tools, Recipes, FAQ, Troubleshooting, Sources, Login, Library and moodboards, Configuration, Resilience, Privacy and terms, Architecture and Writing a Source.
- Wiki sync: Portuguese pages with a language switch, ADR, Support and Context pages, images copied into the wiki, and `npm run wiki:check` for broken links and anchors.

### Fixed

- `related` and `collection` take `cursor`, so the `next` they return gets the next page (#30).
- **Security.** On Windows, a dangling symlink on a save name counts as taken, as it does on Linux and macOS. Before, `save` could create the file the link pointed to, outside the Library ([GHSA-gcjr-r22j-mxc6](https://github.com/vkmtx/botticelli/security/advisories/GHSA-gcjr-r22j-mxc6), #29).

### Changed

- CI adds a packed-tarball MCP smoke on Linux, macOS and Windows, tests on macOS and Windows, dependency review, and a docs job (offline link check, actionlint, wiki-sync dry run).
- Actions are pinned to commit SHAs and every job has a timeout.
- Releases attach a CycloneDX SBOM, with build-provenance and SBOM attestations.
- Dependabot version updates (npm weekly, actions monthly), PR-title lint, a path labeler and OpenSSF Scorecard.
- `.gitattributes` keeps LF line endings.

### Not yet built

- The Hunter and `health` (M4, #5).
- Optional Pinterest login (M5, #6).
- The Are.na adapter (M6, #7).
- The npm package (M7, #8).

## [0.1.0] - 2026-12-02

First release, on GitHub only (no npm package yet). It ships the Pinterest source, the pipeline, the Library and the MCP server with eight tools.

### Added

- **M0, foundation.** TypeScript and ESM toolchain, vitest, CI on Node 22 and 24, `CONTEXT.md`, ADRs 0001 to 0004, the domain types in `src/core/` (`Ref`, `Page`, `Capabilities`, the error classes) and the `Source` interface.
- **M1, Pinterest adapter** (#1). Transport with timeout, retries and proxy support. Anonymous session. Endpoint registry with ordered Candidates, failover and persisted promotion. Shape-based pin extraction. `search`, `related`, `collection` and `get`. `pin.it` short links. Opaque cursors. Image and video download from `*.pinimg.com` with size limits.
- **M2, pipeline** (#2). Filters with a default list of blocked shop and stock domains, dedupe by 64-bit dhash (Reposts within 6 bits), palette by k-means in L\*a\*b\*, palette merging, ranking, and a numbered contact sheet. Image decode, resize and encode in pure JS.
- **M3a, Library and cache** (#3). Library store with a JSON Sidecar per image and `index.json`, board slugs, path confinement with symlink checks, exclusive file creation and atomic index writes. Disk cache with TTLs, a size cap and restricted permissions.
- **M3b, MCP server** (#4). Eight tools over stdio: `search`, `look`, `related`, `collection`, `get`, `save`, `moodboard` and `palette`. Session Handles (`#3` and a stable `p:3f9a`). `botticelli.config.json` for default filters, search size and the Library folder. Search pages cached for 24 hours and thumbnails for 7 days. A static Moodboard page for each Board.
- **M9, visual identity** (#10). Mark, wordmark, emblem, banner, social preview and the Pigmenta palette.
- Roadmap chart (*Charta Itineris*): a star chart with the milestones as medallions, rendered from `scripts/roadmap/milestones.json` by `scripts/roadmap/render.py`.
- **M8, documentation** (#9). Guides in `docs/`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and pull request templates, code owners, roadmap and glossary.

### Changed

- Pinterest adapter reimplemented (transport, session, extraction, source); behaviour unchanged, more regression tests.
- CI runs on Node 22, 22.19 and 24 with `npm pack --dry-run` and a coverage report; CodeQL scans pull requests; a `v*` tag runs the release workflow (#19).
- Biome lint (lint only, the formatter stays off) in `npm run lint` and in CI.

[Unreleased]: https://github.com/vkmtx/botticelli/compare/v0.6.0...dev
[0.6.0]: https://github.com/vkmtx/botticelli/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/vkmtx/botticelli/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/vkmtx/botticelli/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/vkmtx/botticelli/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/vkmtx/botticelli/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/vkmtx/botticelli/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/vkmtx/botticelli/releases/tag/v0.1.0
