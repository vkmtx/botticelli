<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Tools

> **Status:** eight tools are built (M3b, #4): `search`, `look`, `related`, `collection`, `get`, `save`, `moodboard` and `palette`. `visual_search` (M5) and `health` (M4) are planned.

## In one minute

The server has eight tools today: `search`, `look`, `related`, `collection`, `get`, `save`, `moodboard` and `palette`. Two more are planned: `visual_search` and `health`. The typical loop is `search` with a sheet, `look` at the numbers you like, `save` them to a Board, then `moodboard`.

The server talks MCP over stdio. This page is the reference for what each tool takes and gives back. The code is in `src/server/`. Install steps are in [Getting started](./getting-started.md#install-as-an-mcp-server).

## Handles

A Handle is a short name for a Ref inside one MCP session. There are two forms:

- `#3`: the position in the last numbered result. Each `search`, `related` or `collection` call replaces the numbering, so `#3` can point at a different Ref after the next call.
- `p:3f9a`: a stable handle. It does not change for the rest of the session. The `p` is the first letter of the source. The four hex digits come from the SHA-256 of the source, a NUL byte and the ref `key`. If two different Refs in one session would get the same handle, the second one gets a longer one (6 hex digits, then 8, and so on).

Every Ref in a result carries both: `handle` (`#3`) and `stable` (`p:3f9a`). Tools that take a ref accept either one, or a URL or id. An unknown Handle is refused with a clear message, such as `#9 is not in the last result (it has 3 refs)`. Handles are not saved between sessions.

## Overview

| Tool | Purpose | Needs |
|---|---|---|
| `search` | Search one or more sources, filter, optionally render a sheet | `search` Capability |
| `look` | Render a sheet or larger thumbnails of chosen refs | none |
| `related` | "More like this" for a ref | `related` Capability |
| `collection` | Refs of a Pinterest board or an Are.na channel | `collection` Capability |
| `get` | Full detail of one ref | `get` Capability |
| `save` | Download refs into a Board of the Library | none |
| `moodboard` | Build the static HTML page of a Board | a saved Board |
| `palette` | Palette per ref and for a set | none |
| `visual_search` | Find refs that look like a local image (planned, M5) | `visualSearch` Capability (login) |
| `health` | Check every Capability of every Source (planned, M4) | none |

When a Source lacks a Capability, the tool answers with a clear error that names the Source and the Capability. It does not guess.

Every tool result is JSON text. A tool that draws a sheet adds one JPEG image after the text. A failed call comes back with `isError` set and the message only. It never carries a stack trace or request headers.

## `search`

Search, filter, number and optionally lay out a sheet.

| Param | Type | Notes |
|---|---|---|
| `query` | string | Required |
| `sources` | string[] | Optional. Default is every Source with the `search` Capability |
| `limit` | number | How many refs to return, 1 to 100. Default 24, or `search.limit` from [`botticelli.config.json`](./configuration.md#project-config-file-botticelliconfigjson) |
| `cursor` | string | The `next` value from an earlier result of the same query, to get the next page |
| `filters.minWidth` | number | Drop refs with a known width below this. A whole number above zero |
| `filters.orientation` | `any` \| `portrait` \| `landscape` \| `square` | Square is a width/height ratio within 10% of 1 |
| `filters.excludeLowRes` | boolean | Default `true` in the pipeline |
| `filters.media` | `any` \| `image` \| `video` | Default `any` |
| `filters.blockDomains` | string[] | Replaces the default list of shops and stock sites |
| `sheet` | boolean | When set, also return one numbered contact sheet. Default `false` |

The filters are the options of `applyFilters` in `src/pipeline/filters.ts`. Filters you pass override the ones in the config file. Repost removal (dhash distance 6 or less) is on by default.

Search pages are cached for 24 hours, so the same query with the same `limit`, `cursor` and `media` does not hit the Source again. Refs are ranked. `next` is returned only when exactly one Source was searched.

Example call:

```json
{
  "query": "brutalist poster typography",
  "limit": 24,
  "filters": { "minWidth": 600, "orientation": "portrait" },
  "sheet": true
}
```

Result shape (illustrative):

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:3f9a",
      "source": "pinterest",
      "key": "1128714725389331478",
      "imageUrl": "https://i.pinimg.com/originals/aa/bb/cc/hash.jpg",
      "width": 1200,
      "height": 1600,
      "sourceDomain": "example.com",
      "palette": ["#3a2a1c", "#efe3c8"]
    }
  ],
  "dropped": [{ "key": "…", "reason": "blocked domain: etsy.com" }],
  "next": "<opaque cursor>"
}
```

With `sheet: true`, the one numbered JPEG follows the text as an image. It shows the first 36 refs. A Ref whose thumbnail could not be fetched is listed in `dropped` with a `thumbnail: …` reason. A Repost is listed as `repost of <key>`.

Each ref has the fields of `Ref` plus its two handles. Logged out, a Pinterest search gives refs with no real `id` (the anonymous `e1_…` ids cannot be looked up). See [Sources](./sources.md).

## `look`

Show chosen refs side by side.

| Param | Type | Notes |
|---|---|---|
| `refs` | string[] | 1 to 36 Handles (`"#3"`, `"p:3f9a"`) or URLs |
| `size` | `thumb` \| `medium` \| `large` | Image size. Default `medium`. The cells are 236×314, 360×480 and 520×693 px |

```json
{ "refs": ["#3", "#7", "#12"], "size": "medium" }
```

Result: one sheet image, with each cell labelled by the Handle you gave (or its stable handle, for a URL). The text part lists what was shown and what failed. `look` does not renumber the last result. A sheet holds at most 36 tiles. Thumbnails are cached for 7 days.

## `related`

| Param | Type | Notes |
|---|---|---|
| `ref` | string | A Handle, a pin URL, a `pin.it` link or a numeric pin id |
| `limit` | number | 1 to 100. Same default as `search` |
| `sheet` | boolean | Also return a numbered sheet |

```json
{ "ref": "https://www.pinterest.com/pin/1128714725389331478/" }
```

Result: a page of refs like `search`, numbered from `#1`, in the Source's own order (no ranking). Logged out, this is one hop: `RelatedPinFeedResource` works without login. Chaining "related" from search results needs a login, because logged-out search ids (`e1_…`) are refused. With a login (M5) the hops can chain.

## `collection`

| Param | Type | Notes |
|---|---|---|
| `url` | string | A Pinterest board URL (`pinterest.com/<user>/<board>/`), or an Are.na channel (M6) |
| `limit` | number | 1 to 100. Same default as `search` |
| `sheet` | boolean | Also return a numbered sheet |

Result: the same JSON as `related`, plus a `collection` object (`name`, `url`, `description`, `count`, `owner` when known). The refs are numbered from `#1`, in the board's own order.

## `get`

| Param | Type | Notes |
|---|---|---|
| `ref` | string | A Handle, a pin URL or a numeric pin id |

Result: the full `Ref` plus its `stable` handle, with the description up to 2000 characters. `get` does not renumber. An `e1_…` id is refused with an explanation.

## `save`

Download refs into the Library.

| Param | Type | Notes |
|---|---|---|
| `refs` | string[] | 1 to 36 Handles or URLs |
| `board` | string | Board name, 1 to 120 characters. It becomes a folder under the Library (`refs/` by default) |

```json
{ "refs": ["#2", "#5"], "board": "poster typography" }
```

Result:

```json
{
  "board": "poster typography",
  "saved": [{ "input": "#2", "stable": "p:3f9a", "path": "…/refs/poster-typography/01_….jpg", "sidecarPath": "….jpg.json", "bytes": 183422 }],
  "failed": [{ "input": "#5", "error": "…" }]
}
```

One failed ref does not stop the rest. When every ref failed, the call comes back with `isError` set. The Sidecar of each saved ref carries its palette and dhash. A stable handle from earlier in the session still saves the original Ref, even after a newer search renumbered `#1`. Saving the same ref twice into a Board returns the existing file. See [Library and moodboards](./library-and-moodboards.md) for the layout and safety rules, which are built.

## `moodboard`

| Param | Type | Notes |
|---|---|---|
| `board` | string | A Board that has saved refs |

Result: `{ "path": "…/refs/<board>/moodboard.html", "refs": 3, "palette": ["#3a2a1c", …] }`. The page is static. It shows the refs, the combined palette and the credits, in the identity of [`docs/brand.md`](brand.md). A Board with no saved refs is an error. Running it again replaces only `moodboard.html`.

## `palette`

| Param | Type | Notes |
|---|---|---|
| `refs` | string[] | 1 to 36 Handles or URLs |

Result: `{ refs: [{ input, stable, palette }], set, failed }`. Up to 5 colours per ref and one palette (`set`) for all of them. The code behind it is `palette` and `mergePalettes` in `src/pipeline/palette.ts`.

## `visual_search`

> Ships only if the logged-in probe passes in M5 ([ADR 0004](./adr/0004-optional-login.md)). Otherwise the Capability stays `false` and the reason is documented.

| Param | Type | Notes |
|---|---|---|
| `image` | string | A local file path |

Result: a page of refs that look like the image. Pinterest's visual search answers 401 when logged out (measured 2026-12-02), so this needs a [login](./login.md).

## `health`

No parameters. Tests each Capability of each Source. A failure triggers the Hunter. The result says what was checked and what was recovered. Both parts are planned (M4, #5), and the tool is not registered yet. See [Resilience](./resilience.md#hunter-and-health-planned-m4).

## Worked example: a typical session

> Illustrative. The calls are real. The refs and numbers will differ.

1. The agent calls `search` with `{"query": "editorial photography warm light", "limit": 30, "sheet": true}`. It gets 30 numbered refs and one contact sheet.
2. It reads the sheet and sees that `#4`, `#9` and `#17` fit. It calls `look` with `{"refs": ["#4", "#9", "#17"], "size": "large"}` to inspect them closer.
3. It calls `related` on `#9`. Logged out, this works only when `#9` has a real pin id. If `#9` came from a logged-out search, it has an anonymous id, and the agent gets a clear error instead.
4. It calls `save` with `{"refs": ["#4", "#9", "#17"], "board": "warm light"}`. The Library now has `refs/warm-light/01_<key>.jpg` and a sidecar next to each.
5. It calls `moodboard` with `{"board": "warm light"}`. It gets `refs/warm-light/moodboard.html`.

## Troubleshooting / FAQ

**Why can I not call `related` on a search result?** Logged-out Pinterest search returns anonymous ids that cannot be looked up. This was measured on 2026-12-02. Use a real pin link, or log in (M5).

**What happens when a source cannot do something?** The tool returns a clear error that names the source and the Capability. A `CapabilityError` carries the reason.

**Are handles saved between sessions?** No. A Handle lives in one MCP session. The files in the Library are what persist.

**Is `visual_search` guaranteed?** No. It ships only if the logged-in probe works in M5.
