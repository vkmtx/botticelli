<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Getting started

> **Status:** build and test are built (M0 to M3a). Installing as an MCP server is planned (M3b, #4; npm release M7, #8). This page says which is which.

## In one minute

You need Node 22.19 or newer. Clone, `npm ci`, `npm test`. You cannot yet install botticelli as an MCP server, because the server is not built. You can call the Pinterest source and the pipeline from your own scripts.

## Requirements

- Node.js `>=22.19.0` (the `engines` field in `package.json`). CI runs Node 22 and 24.
- npm.
- No native dependencies, no compiler toolchain. Images are decoded in pure JS ([ADR 0003](./adr/0003-no-native-deps.md)).
- Network access to `www.pinterest.com` and `*.pinimg.com` for live use. The offline tests need none.

## Build and test today

There is no published package and no running MCP server yet. What you can do is build and test the library code.

```sh
git clone https://github.com/vkmtx/botticelli.git
cd botticelli
npm ci
npm run typecheck
npm test
npm run build
```

| Script | What it does |
|---|---|
| `npm run build` | Compiles `src/` to `dist/` with `tsc -p tsconfig.build.json` |
| `npm run typecheck` | `tsc --noEmit` over `src`, `test` and the config files |
| `npm test` | The offline suite (vitest). It never touches the network |
| `npm run test:live` | The live canary against the real Pinterest. Run it by hand |

The smallest use of the Pinterest source, from a script in the repo:

```ts
import { createPinterestSource } from './src/sources/pinterest/index.js';

const pinterest = createPinterestSource();
const page = await pinterest.search('minimal interior design', { limit: 10 });
for (const ref of page.refs) console.log(ref.key, ref.width, ref.imageUrl);

// Next page: pass the opaque cursor back.
const more = await pinterest.search('minimal interior design', { limit: 10, cursor: page.next });
```

The pipeline works on `Ref`s and decoded thumbnails. See [Architecture](./architecture.md).

## Worked example: search, filter, dedupe, sheet

This script does by hand what the planned `search` tool will do. It searches Pinterest, drops small and landscape refs, downloads thumbnails, computes a dhash and a palette for each, removes Reposts, ranks the rest and writes one numbered contact sheet. Save it in the repo root as `example.ts` and run it with a TypeScript runner (for example `npx tsx example.ts`). It type-checks against the current code.

```ts
import { writeFile } from 'node:fs/promises';
import { createPinterestSource } from './src/sources/pinterest/index.js';
import { applyFilters, decode, dedupe, dhash, palette, rank, renderSheet, type RawImage } from './src/pipeline/index.js';
import type { Ref } from './src/core/types.js';

const pinterest = createPinterestSource();
const { refs } = await pinterest.search('brutalist poster typography', { limit: 24 });

const { kept, dropped } = applyFilters(refs, { minWidth: 600, orientation: 'portrait' });
console.log(`kept ${kept.length}, dropped ${dropped.length}`);

const pixels = new Map<string, RawImage>();
const prepared: Ref[] = [];
for (const ref of kept) {
  const thumb = await pinterest.fetchImage(ref.imageUrl, 'thumb');
  const raw = decode(thumb.bytes, thumb.mimeType);
  pixels.set(ref.key, raw);
  prepared.push({ ...ref, dhash: dhash(raw), palette: palette(raw) });
}

const { kept: unique, reposts } = dedupe(prepared);
console.log(`${reposts.length} reposts removed`);

const top = rank(unique).slice(0, 36);
const sheet = renderSheet(top.map((ref, i) => ({ image: pixels.get(ref.key)!, label: `#${i + 1}` })));
await writeFile('sheet.jpg', sheet);
```

What to expect:

- The first line prints how many refs the filters kept and dropped. `dropped` also holds the reason for each ref, such as `min-width: 480 < 600` or `blocked domain: etsy.com`.
- `sheet.jpg` is one image, at most 1568 px wide, with `#1`, `#2`, ... in the corner of each cell.
- A search with no login returns refs without a real `id`. That is normal ([Sources](./sources.md)).

## Troubleshooting / FAQ

**`npm ci` fails with an engine error.** Your Node is older than 22.19.0. Check `node --version`.

**`npm test` fails with a network error.** It should not. The offline suite never touches the network. A failing test means a real regression: open an issue with the output.

**My script gets `Network error reaching www.pinterest.com`.** The host is unreachable from your network. Set `BOTTICELLI_PROXY` (or `HTTPS_PROXY`) and try again. See [Configuration](./configuration.md).

**A call times out.** The default wait is 20 seconds for headers, and 20 seconds of silence between body chunks. Raise it with `BOTTICELLI_TIMEOUT_MS`.

**`search` returned fewer refs than my `limit`.** Pinterest sometimes ends a feed early, and ads are dropped. Pass the `next` cursor to get more, if there is one.

**`this is an anonymous search-result id`.** You passed an `e1_…` id to `get` or `related`. Logged-out search ids cannot be looked up. Use a real pin link (`pinterest.com/pin/<number>/`) or a numeric id.

**Pinterest changed and nothing works.** See [Resilience](./resilience.md) and open a "source broken" issue. A quick fix is one new Candidate in `endpoints.default.json`.

**Where did my learned endpoints go?** To `~/.config/botticelli/endpoints.json`, or the path in `BOTTICELLI_ENDPOINTS_FILE`.

## Planned install

> **Planned (M3b, #4 and M7, #8).** Neither command works yet. Names may change.

Run the server with `npx`:

```sh
npx botticelli
```

Add it to one project in Claude Code:

```sh
claude mcp add -s project botticelli -- npx -y botticelli
```

The package `bin` already points to `dist/server/index.js`, which does not exist until M3b.

## Next

- [Tools](./tools.md): what the agent will be able to call.
- [Configuration](./configuration.md): environment variables you can set today.
- [Sources](./sources.md): what works logged out.
