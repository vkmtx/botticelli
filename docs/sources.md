<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Sources

> **Status:** Pinterest logged out is built (M1). Pinterest logged in is built (M5, #6). Are.na is planned (M6, #7).

## In one minute

Pinterest works without a login: search, related (one hop), boards and pin details. Visual search and chained related need an optional [login](./login.md), which is built. Are.na is planned: its public channels and blocks can be read without a token, and its search needs a token of a Premium account. Run `capabilities()` on a source to see what it can do right now.

A Source is a place Refs come from. Each Source reports what it can do through `capabilities()`. A Capability can depend on login. `whyNot(capability)` says what is missing: logged out, the Pinterest source explains there how to log in for `visualSearch`, and for `related` from a search result.

## Capability matrix

What each method of the `Source` interface is, whether an adapter must have it, what the Pinterest adapter reports today, and which MCP tool uses it. The code is in `src/sources/types.ts` and `src/sources/pinterest/pinterest.ts`.

| Method | Capability | Required | Pinterest today | Used by |
|---|---|---|---|---|
| `search` | `search` | yes | `true` | `search` |
| `related` | `related` | no | `true` (real pin ids only. Logged out that means one hop) | `related` |
| `collection` | `collection` | no | `true` (public boards) | `collection` |
| `get` | `get` | no | `true` (real pin ids only) | `get`, and `look`, `save` and `palette` to resolve a URL or id |
| `visualSearch` | `visualSearch` | no | `true` when a cookie file is set and Pinterest has not refused the login, else `false`. The method is always on the object | `visual_search` |
| `fetchImage` | none | yes | always available. `*.pinimg.com` only | every tool that shows or saves an image |

`fetchVideo` is an optional `Source` method that downloads a Ref's single-file video for `frames` (MP4 or fragmented MP4, never HLS). It only fetches from the Source's own CDN, the size is capped, and the Pinterest source has it.

## Where the defaults come from

Two layers set how many refs a call returns, and they are not the same number.

| Layer | `search` | `related` | `collection` | `visual_search` | Set in |
|---|---|---|---|---|---|
| The Pinterest adapter, when you call it from code without `limit` | 20 | 20 | 25 | 20 | `DEFAULT_LIMIT` in `src/sources/pinterest/pinterest.ts` |
| The MCP tools, when the tool call has no `limit` | 24 | 24 | 24 | 24 | `search.limit` in [`botticelli.config.json`](./configuration.md#project-config-file-botticelliconfigjson), default 24 |

The MCP tools always pass a `limit` to the adapter, so the adapter's 20 and 25 never apply through the server. They apply to a script that calls `createPinterestSource()` directly. An explicit `limit` wins in both layers. The tools accept 1 to 100.

## Capabilities

| Capability | Pinterest, logged out | Pinterest, logged in | Are.na |
|---|---|---|---|
| `search` | yes (built, M1) | yes, with real pin ids (built, M5) | planned (M6). Needs a token of a Premium account |
| `related` | yes, one hop. Needs a real pin link or numeric id (built, M1) | chained from search results (built, M5) | not in the v1 plan |
| `collection` | yes, public boards (built, M1) | public boards. Private boards: not tested | channels, no token needed (planned, M6) |
| `get` | yes, with a real pin link or numeric id (built, M1) | yes, also on search results (built, M5) | blocks, no token needed (planned, M6) |
| `visualSearch` | no. Answers 401 | yes, a pin plus an optional crop (built, M5. Probed 2026-12-05) | no |

What was measured on 2026-12-02, from the plan and the ADRs:

- Logged-out search, board and related results carry no real pin id (seen in live captures on 2026-12-02). So `related` on a Handle from those results is refused with "… has no page of its own to look up". Pass a pin link (`pinterest.com/pin/<id>/`), a `pin.it` link or the numeric id instead. Chaining `related` from search results needs a [login](./login.md) (M5), which gives real pin ids.
- `RelatedPinFeedResource` works logged out. `RelatedModulesResource` needs a login.
- `VisualSearchFlashlightUnifiedResource` answers 401 logged out. Logged in it works (probed 2026-12-05).
- 30 searches in a row and 10 in parallel, logged out, were not blocked.

## Pinterest

Built in M1. It reads the JSON resources of `www.pinterest.com` with no browser and no login ([ADR 0002](./adr/0002-scraping-and-terms.md)).

### What you can pass in

| Input | Accepted forms |
|---|---|
| Pin (`related`, `get`, `visualSearch`) | A numeric id. A `pinterest.<tld>/pin/<id>/` URL on any regional Pinterest domain. A `pin.it` short link |
| Board (`collection`) | `https://www.pinterest.com/<user>/<board>/` on any regional Pinterest domain, or `<user>/<board>`. Board sections are not supported: a link that goes past the board is refused and the error names the board link. Pinterest's own pages (`/pin/…`, `/search/…`, `/ideas/…`, `/today/…`, `/settings/…`) and profile tabs (`/<user>/_saved/`) are refused as "is not a board" before any request |
| Anonymous id | An `e1_…` id, when one shows up, is refused with a `CapabilityError` that says what to do. Results with no id at all are refused with "… has no page of its own to look up" |

A pin URL may carry a slug before the id (`/pin/<slug>--<id>`). The id is extracted.

### `pin.it` short links

The adapter follows a short link by hand, one hop at a time: `pin.it`, then Pinterest's own redirect, then the pin page. Every hop must be HTTPS and stay on `pin.it` or a real Pinterest host. At most 5 requests are made. A link that leaves Pinterest, loops, or does not lead to a pin is refused with a `RefusedError`.

### Cursors

`search`, `related` and `collection` return `next` when more refs exist. Pass it back as `cursor` with the same call. Treat it as opaque. It records the endpoint that issued it, the bookmark that fetches a page and how many of that page's refs you already got, so no page is cut short and lost.

A cursor that does not come from this source is refused. A call with a cursor only tries the endpoint Candidate that issued it, because a bookmark belongs to one resource. When that endpoint is no longer in use, the cursor is refused: run the call again without it ([Resilience](./resilience.md#failover-rules)).

One call reads at most 12 pages. When the adapter is called from code without a `limit`, the default is 20 for `search` and `related`, and 25 for `collection`. The MCP tools use `search.limit` instead ([Where the defaults come from](#where-the-defaults-come-from)). Ads (promoted pins) are dropped.

### Image sizes

`fetchImage(url, size)` rewrites the size segment of an `i.pinimg.com` URL:

| `size` | Tries, in order |
|---|---|
| `thumb` | `236x`, `474x`, `736x`, `originals` |
| `medium` | `474x`, `736x`, `originals` |
| `large` | `1200x`, `736x`, `originals` |
| `original` | `originals` |

If none of the renditions answers, it tries the URL you gave. Resized renditions are always JPEG, so a PNG, GIF or WebP original is requested as `.jpg` at those sizes ([ADR 0003](./adr/0003-no-native-deps.md)). The answer must have an `image/*` content type.

Limits:

- Images: 30 MB.
- Videos: 200 MB (`fetchVideo`, only on the Pinterest source). HLS playlists (`.m3u8`) are refused. The adapter prefers a 720p MP4 rendition and steps down `_720w`, `_540w`, `_360w` for fragmented MP4.
- Redirects on image and video downloads are an error.

A ref is flagged `lowRes` when its largest image is under 500 px wide.

### Hosts the code talks to

| Host | Why |
|---|---|
| `www.pinterest.com` | Resource calls (`/resource/<Name>Resource/get/`) |
| `pin.it` | Short links |
| `*.pinimg.com` over HTTPS | Image and video downloads. Any other host is refused |
| A Pinterest regional host (`pinterest.fr`, `br.pinterest.com`, `pinterest.co.uk`…) | Only as the target of a pin URL or a short-link hop |

### Refs

Fields a Pinterest ref can have: `key`, `id`, `pageUrl`, `title`, `description`, `altText`, `imageUrl`, `width`, `height`, `lowRes`, `dominantColor`, `video`, `sourceLink`, `sourceDomain`, `collection`, `author`, `saves`, `createdAt`. Without a numeric id, `key` is a 16-character SHA-1 prefix of the image URL and `id` and `pageUrl` are absent. The pipeline fills `palette` and `dhash` later.

## Pinterest, logged in

> **Status:** built (M5, #6). See [Login](./login.md).

Point `BOTTICELLI_PINTEREST_COOKIE_FILE` at a cookie file and the adapter sends the session with every Pinterest resource call. It unlocks real pin ids in `search`, so `related` and `get` work on search results and `related` chains. It also unlocks `visualSearch`. Private boards were not tested. Anonymous stays the default.

The file is read on the first Pinterest call and kept once it is accepted. If the file is set but refused, every Pinterest call fails with the reason, and the next call reads the file again, so a fix takes effect without a restart. If Pinterest refuses the session (401 or 403), `capabilities()` reports `visualSearch: false` from then on and `visual_search` says to make the file again. The search cache key includes the capabilities, so results cached logged out are not reused after login.

## Are.na

> **Status:** planned (M6, #7). This describes the design. None of it is in `src/` yet.

A client for the Are.na v3 API, built in two steps:

1. **Without a token:** channels (the `collection` Capability) and `get`. `capabilities()` reports `search: false`, and `search` throws a `CapabilityError` that says what it needs. The `search` tool already leaves out, by default, a Source that reports `search: false`.
2. **With a token:** `search`, reported `true` only when the account can use it. Issue #7 proposes `BOTTICELLI_ARENA_TOKEN` as the environment variable.

Downloads will be limited to HTTPS CDN hosts of Are.na and a size limit per file.

What the API allows, checked on 2026-12-28 with requests without a token and against the published [OpenAPI document](https://api.are.na/v3/openapi.json):

- The contents of a public channel and a single block answer without a token. `/v3/search` answers 401.
- The OpenAPI document marks `/v3/search` as Premium only. A token of a free account was not tried.
- Reads per minute, across the whole API: 30 without a token (counted per IP address), 120 on a free account, 300 on Premium. Past the limit the API answers 429.
- Channels and blocks follow their visibility. One that is not public needs a token of an account that can see it.
- The API is not for scraping or bulk data collection, and systematic downloading is prohibited. The adapter reads a page when you ask for it and never walks a whole channel on its own.

## Adding a Source

See [Writing a Source](./writing-a-source.md) for the step-by-step guide, and [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-source-adapter) for the rules of a pull request.

## Worked example: reading capabilities

```ts
import { createPinterestSource } from './src/sources/pinterest/index.js';

const pinterest = createPinterestSource();
console.log(pinterest.capabilities());
// Logged out: { search: true, related: true, collection: true, get: true, visualSearch: false }
// With BOTTICELLI_PINTEREST_COOKIE_FILE set: visualSearch is true

// A board, then a second page.
const first = await pinterest.collection!('awsmd_com/app-design', { limit: 12 });
console.log(first.collection.name, first.collection.count, first.refs.length);
const second = await pinterest.collection!('awsmd_com/app-design', { limit: 12, cursor: first.next });

// A short link resolves to a pin id, then the related feed.
const related = await pinterest.related!('https://pin.it/xxxxxxx', { limit: 10 });
```

The code calls `collection!` and `related!` because both methods are optional in the `Source` interface. `pinterest.visualSearch` always exists on the object, but it only works when `capabilities().visualSearch` is `true`. Called logged out, it throws a `CapabilityError`. A logged-in call takes a pin ref and an optional crop: `pinterest.visualSearch!('1128714725389331478', { limit: 12, crop: { x: 0, y: 0, w: 1, h: 0.5 } })`.

## Troubleshooting / FAQ

**`Not a cursor from this source`.** You passed a cursor that is not from the Pinterest adapter, or you changed it. Pass `next` back unchanged.

**`This cursor comes from an endpoint that Pinterest … does not use now`.** The endpoint changed since the first page, or the cursor belongs to another call (a `search` cursor in `related`). Run the call again without `cursor`.

**`The short link … did not lead to a pin`.** The `pin.it` link is dead or points to a board or profile. Use a pin link.

**`Pinterest search failed on every known endpoint`.** All Candidates for that capability failed. If the message holds an HTTP status such as 403 or 404 for every one, Pinterest probably changed. See [Resilience](./resilience.md).

**`Network error reaching …`.** No endpoint swap fixes this, so none is tried. Check your connection or set `BOTTICELLI_PROXY`.

**`<url> answered with text/html, not an image`.** The CDN sent an error page. Try another size.

**Board returns fewer refs than its `count`.** Pinterest counts pins that the feed does not always serve (ads, removed pins). The adapter retries a short feed up to 3 times before it stops.
