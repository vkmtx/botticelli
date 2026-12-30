# State of the project, for agents

> Snapshot for an agent (or a person) picking botticelli up cold. Update it when a milestone lands. Last updated 2026-12-29.

Read first, in this order: `CONTEXT.md` (domain terms), `docs/adr/` (decisions; a tradeoff recorded there is by design), `CONTRIBUTING.md` (rules), `docs/architecture.md`.

## Where things are

| What | State |
|---|---|
| Release | v0.6.0, GitHub release only (tarball + notes). No npm package (M7, #8) |
| MCP server | 15 tools over stdio: `search`, `look`, `related`, `collection`, `visual_search`, `get`, `palette`, `frames`, `save`, `remove`, `moodboard`, `library`, `health`, `login`, `logout`. `visual_search` needs the optional login. `login` opens a browser window and saves the session (#50); `logout` is annotated `destructiveHint` (#52); `login` honours the call's cancel and sends progress (#55). A live login from Brazil (2026-12-07) set its session on `.pinterest.com` |
| Sources | Pinterest and Are.na. **Are.na** (`src/sources/arena/`, M6): `collection` and `get` over the public v3 API with no token, 30 reads a minute per IP, so 3 pages of 50 per call and answers reused for 5 minutes; `search` is reported off. **Pinterest**: anonymous by default; optional login from the default cookie file (`~/.config/botticelli/pinterest.cookie`) or `BOTTICELLI_PINTEREST_COOKIE_FILE`, which wins (M5; lifecycle #49: re-read without restart, expiry notice, `logout`, login state in `health`). Interactive login in a browser window is built (#50, ADR 0006): the `login` tool and `botticelli login <source>` open a visible Chromium, and botticelli writes the cookie file at 0600 itself. The Hunter (`src/sources/pinterest/hunter.ts`, M4) recovers a dead Candidate by itself with a headless Chrome; `BOTTICELLI_HUNTER=off` turns it off. Are.na is M6 (#7) |
| Milestones | M0–M5 and M9 done. M8 docs in progress (#9): every guide in `docs/` has a Portuguese twin in `docs/pt-BR/`; Glossary, Decisions, Roadmap, Brand, Releasing and the repo-root files (CONTRIBUTING, CONTEXT…) stay English only. M6 Are.na (#7): `collection` and `get` are done; `search` is left and needs a token of a Premium account, to be confirmed with the owner ([Sources](../sources.md#arena)). Then M7 npm (#8) |
| Open bugs | None. Known limit: on coarse-timestamp filesystems (FAT/exFAT) a same-size rewrite of the cookie file within one tick is not seen as a change (#52; not reproducible on APFS). #29 (Windows: a dangling symlink on a save name was not seen as taken) and #30 (`cursor` on `related`/`collection`) shipped in v0.1.1 (#29 with advisory GHSA-gcjr-r22j-mxc6) |

## How work flows

- Branch from `dev` (`feat/`, `fix/`, `docs/`, `ci/`). PR into `dev`. `main` only takes release PRs from `dev` with a merge commit; a `vX.Y.Z` tag on `main` runs `release.yml`. See [Releasing](../releasing.md).
- PR titles are linted on `pull_request` (`pull_request_target` is blocked by GitHub since 2026-12-02, #59; `labeler` skips fork PRs) (Conventional Commits with a scope, list in CONTRIBUTING and `.github/workflows/pr-title.yml`). Squash merges use the PR title.
- Required checks on `dev` and `main` (checked 2026-12-28): only `test (22)` and `test (24)`. Also run on every PR, without blocking the merge: `test (22.19)`, `smoke (ubuntu|macos|windows)`, `test-os (macos|windows)`, `deps`, `docs`, `analyze (javascript-typescript)` (CodeQL). Read their results before you merge. CodeQL also runs on push to `dev` and `main`; the OpenSSF Scorecard runs on push to `dev` and by hand.
- Before a PR: `npm run lint && npm run typecheck && npm test`. After changing `src/server/**` or the Pinterest adapter, also run `npm run build && node scripts/e2e.mjs` (live Pinterest) and `node scripts/smoke.mjs <bin>`.

## Things that are easy to get wrong

- **The server stays Source-agnostic** (ADR 0001). A Source marks a refusal `final` (`RefusedError`, `{ final: true }`) when the input is its own page that is not a ref; the server never carries a host list.
- **Library safety.** The Board folder is confined; a default `refs/` that is a symlink is refused; a `library` in `botticelli.config.json` (a cloned project can ship one) must stay inside the working directory, symlinks included (`assertLibraryRoot`, from `libraryOrigin`); only `BOTTICELLI_LIBRARY` (which wins) may point anywhere. Saves never overwrite. A save or `remove` holds `index.lock`; `remove` deletes only files the index lists. A saved image stands in for a download that failed (ADR 0007).
- **Logged-out Pinterest results carry no pin id.** `related` on a search Handle is refused before any request, with the way forward (`get` answers from the session) unless a login is on (default cookie file or `BOTTICELLI_PINTEREST_COOKIE_FILE`, M5).
- **The Hunter's browser in tests.** `createPinterestSource` uses the real browser only when neither `transport` nor `launchBrowser` is passed; a unit test with a fake transport gets no Hunter unless it injects a fake `launchBrowser`. A sniffed Candidate is third-party input: `candidateProblem` in `hunter.ts` is the gate, and the page opened is always built from the bundled default, never a learned one.
- **Install from the release:** download the tarball first. npm 12 refuses `npm install -g <url>` by default (`allow-remote=none`).
- **The wiki is generated.** Edit `docs/`, then `npm run wiki:check` and `npm run wiki:sync -- <clone of botticelli.wiki.git>`. Never edit the wiki by hand. Home comes from `docs/README.md`; Portuguese pages live in `docs/pt-BR/`.
- **Roadmap chart** is rendered: edit `scripts/roadmap/milestones.json`, then `python3 scripts/roadmap/render.py --font <Cinzel.ttf>` (ImageMagick 7).
- **No scheduled automations** unless the owner asks: CodeQL and Scorecard run on push/PR only; the live canary (`npm run test:live`) is manual.
- **Brand:** no credits to AI tools or third parties anywhere; the identity rules are in [Brand](../brand.md).
