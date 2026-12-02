<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Tools

> **Status:** planned (M3b, #4). This describes the design; names and parameters may change. No tool exists in `src/` today.

## In one minute

Ten tools are planned: `search`, `look`, `related`, `collection`, `get`, `save`, `moodboard`, `palette`, `visual_search` and `health`. The typical loop is `search` with a sheet, `look` at the numbers you like, `save` them to a Board, then `moodboard`. None of this is callable yet. The pieces underneath are built and tested.

The MCP server will expose ten tools over stdio. This page is the reference for what each will take and give back. The shapes of `Ref`, `Page` and `Capabilities` are real (`src/core/types.ts`). The tool wrappers around them are not built.

## Handles

A Handle is a short name for a Ref inside one MCP session. Two forms are planned:

- `#3`: the position in the last result.
- `p:3f9a`: a stable handle. The `p:` prefix is the source and the rest is derived from the ref key. The exact derivation is not decided yet.

Tools that take a ref accept a Handle or a URL.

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
| `visual_search` | Find refs that look like a local image | `visualSearch` Capability (login) |
| `health` | Check every Capability of every Source | none |

When a Source lacks a Capability, the tool answers with a clear error. It does not guess.

## `search`

Search, filter, number and optionally lay out a sheet.

| Param | Type | Notes |
|---|---|---|
| `query` | string | Required |
| `sources` | string[] | Optional. Default is every Source with the `search` Capability |
| `limit` | number | How many refs to return. The default is not decided |
| `filters.minWidth` | number | Drop refs with a known width below this |
| `filters.orientation` | `any` \| `portrait` \| `landscape` \| `square` | Square is a width/height ratio within 10% of 1 |
| `filters.excludeLowRes` | boolean | Default `true` in the pipeline |
| `filters.media` | `any` \| `image` \| `video` | Default `any` |
| `filters.blockDomains` | string[] | Replaces the default list of shops and stock sites |
| `sheet` | boolean | When set, also return one numbered contact sheet |

The filters are the options of `applyFilters` in `src/pipeline/filters.ts`. Repost removal (dhash distance 6 or less) is on by default.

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
  "next": "<opaque cursor>",
  "sheet": "<one JPEG, numbered cells>"
}
```

Each ref has the fields of `Ref` plus its handle. Logged out, a Pinterest search gives refs with no real `id` (the anonymous `e1_…` ids cannot be looked up). See [Sources](./sources.md).

## `look`

Show chosen refs side by side.

| Param | Type | Notes |
|---|---|---|
| `refs` | string[] | Handles (`"#3"`) or URLs |
| `size` | `thumb` \| `medium` \| `large` | Image size. Planned values follow `ImageSize` |

```json
{ "refs": ["#3", "#7", "#12"], "size": "medium" }
```

Result: one sheet image, or larger thumbnails. A sheet holds at most 36 tiles.

## `related`

| Param | Type | Notes |
|---|---|---|
| `ref` | string | A Handle, a pin URL, a `pin.it` link or a numeric pin id |

```json
{ "ref": "https://www.pinterest.com/pin/1128714725389331478/" }
```

Result: a page of refs like `search`. Logged out, this is one hop: `RelatedPinFeedResource` works without login. Chaining "related" from search results needs a login, because logged-out search ids (`e1_…`) are refused. With a login (M5) the hops can chain.

## `collection`

| Param | Type | Notes |
|---|---|---|
| `url` | string | A Pinterest board URL (`pinterest.com/<user>/<board>/`), or an Are.na channel (M6) |

Result: the collection info (`name`, `url`, `description`, `count`, `owner` when known) and a page of refs.

## `get`

| Param | Type | Notes |
|---|---|---|
| `ref` | string | A Handle, a pin URL or a numeric pin id |

Result: the full `Ref`, with the description up to 2000 characters. An `e1_…` id is refused with an explanation.

## `save`

Download refs into the Library.

| Param | Type | Notes |
|---|---|---|
| `refs` | string[] | Handles or URLs |
| `board` | string | Board name. It becomes a folder under `refs/` |

```json
{ "refs": ["#2", "#5"], "board": "poster typography" }
```

Result: per ref, the file path and the sidecar path. Saving the same ref twice into a Board returns the existing file. See [Library and moodboards](./library-and-moodboards.md) for the layout and safety rules, which are built.

## `moodboard`

| Param | Type | Notes |
|---|---|---|
| `board` | string | A Board that has saved refs |

Result: the path of `refs/<board>/moodboard.html`, a static page with the refs, the combined palette and the credits. It uses the identity in [`docs/brand.md`](brand.md).

## `palette`

| Param | Type | Notes |
|---|---|---|
| `refs` | string[] | Handles or URLs |

Result: up to 5 colours per ref and one palette for the set. The code behind it is `palette` and `mergePalettes` in `src/pipeline/palette.ts`.

## `visual_search`

> Ships only if the logged-in probe passes in M5 ([ADR 0004](./adr/0004-optional-login.md)). Otherwise the Capability stays `false` and the reason is documented.

| Param | Type | Notes |
|---|---|---|
| `image` | string | A local file path |

Result: a page of refs that look like the image. Pinterest's visual search answers 401 when logged out (measured 2026-12-02), so this needs a [login](./login.md).

## `health`

No parameters. Tests each Capability of each Source. A failure triggers the Hunter. The result says what was checked and what was recovered. Both parts are planned (M4, #5). See [Resilience](./resilience.md#hunter-and-health-planned-m4).

## Worked example: a typical session

> Illustrative. None of these calls works today.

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
