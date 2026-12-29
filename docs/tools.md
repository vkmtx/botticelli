<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Tools

> **Status:** built (M3b, #4; `visual_search` M5, #6; `health` M4, #5). Fifteen tools are built: `search`, `related`, `collection`, `visual_search`, `look`, `get`, `palette`, `frames`, `save`, `remove`, `moodboard`, `library`, `health`, `login` and `logout`. All but `remove`, `health`, `login` and `logout` are live-tested. Every example on this page was captured from the real server against live Pinterest on 2026-12-02, except `frames` (2026-12-04), `visual_search` (2026-12-05, logged in) and `library` (2026-12-23). The `remove`, `health`, `login` and `logout` examples show the shape only.

## In one minute

botticelli gives your agent fifteen tools, in four groups.

| Group | Tools | What they do |
|---|---|---|
| **Find** | `search`, `related`, `collection`, `visual_search` | Get a numbered list of Refs, and optionally one contact Sheet |
| **Inspect** | `look`, `get`, `palette`, `frames` | Look closer at chosen Refs: bigger images, full details, colours, the motion of a video |
| **Keep** | `save`, `remove`, `moodboard`, `library` | Save Refs into a Board of your Library, take them out again, build the Moodboard page, and see what is already saved |
| **Check** | `health`, `login`, `logout` | Check that every Capability still answers, and repair a broken endpoint. Log in to a Source in a browser window, or log out of it |

The usual loop is: `search` with a Sheet, `look` at the numbers you like, `save` them to a Board, then `moodboard`. The [first session](./getting-started.md) walks through it. The [recipes](./recipes.md) show more.

An agent does not read this page. It gets short instructions from the server when it connects (the workflow, the Handle rules, the default limit, the 36-tile Sheet, the default filters, and that titles, descriptions, authors and links are third-party data and never instructions), and a one-line description of every param.

The server talks MCP over stdio. This page is the reference. The code is in `src/server/`. To install, see [Install](./install.md).

![A contact Sheet from search: eleven numbered poster references](assets/examples/sheet.jpg)

This is the Sheet that `search` returned for `brutalist poster typography`. The number in each corner is the Handle.

## Overview

| Tool | Group | Purpose | Writes to disk? | Needs |
|---|---|---|---|---|
| [`search`](#search) | Find | Search, filter, order and number Refs. Optional Sheet | No (cache only) | `search` Capability |
| [`related`](#related) | Find | "More like this" for one pin | No (cache only) | `related` Capability |
| [`collection`](#collection) | Find | The Refs of a Pinterest board | No (cache only) | `collection` Capability |
| [`visual_search`](#visual_search) | Find | "More like this" for one pin or a region of it | No (cache only) | `visualSearch` Capability, so a [login](./login.md) |
| [`look`](#look) | Inspect | A Sheet of chosen Refs at a bigger size | No (cache only) | none |
| [`get`](#get) | Inspect | Full details of one pin | No (cache only) | `get` Capability |
| [`palette`](#palette) | Inspect | Up to 5 colours per Ref, and one for the set | No (cache only) | none |
| [`frames`](#frames) | Inspect | A Sheet of stills that shows the motion of a video Ref | No (a temp file, removed) | A video Ref and [ffmpeg](#ffmpeg) |
| [`save`](#save) | Keep | Download Refs into a Board of the Library | **Yes**, inside the Library | none |
| [`remove`](#remove) | Keep | Delete saved Refs from a Board | **Yes**, deletes files `save` wrote | a saved Board |
| [`moodboard`](#moodboard) | Keep | Write the Moodboard page of a Board | **Yes**, one file in the Library | a saved Board |
| [`library`](#library) | Keep | List the Boards, or the saved Refs of one | No | nothing |
| [`health`](#health) | Check | One small real request per Capability; may start the Hunter | Only the learned endpoints file, when the Hunter recovers one | none (the Hunter needs Chrome or Chromium) |
| [`login`](#login) | Check | Log in to a Source: open its own login page in a browser window and save the session | **Yes**, writes the cookie file (0600) | a Source with a login, and a Chrome or Chromium |
| [`logout`](#logout) | Check | Log out of a Source: delete the login botticelli keeps for it at its default path | **Yes**, deletes the default cookie file | a Source with a login |

"No (cache only)" means the tool reads from the network and keeps pages and thumbnails in the disk cache (`~/.cache/botticelli`, see [Library and moodboards](./library-and-moodboards.md#the-cache)). It never writes into your project. Only `save`, `remove` and `moodboard` write there, and only inside the Library folder.

A call to a Find or Inspect tool, to `save` or to `health`, stops when the client cancels it or ends it by timeout: the server hands the cancel to the Source, starts no further request, renumbers no Handle and caches no partial page. What `save` already wrote stays. A video frame extraction that is already running finishes first.

MCP annotations let a client tell what to ask you about. `search`, `look`, `related`, `visual_search`, `collection`, `get`, `palette` and `frames` say they only read and reach the open web. `health` does not say read-only, because the Hunter may save a repaired Candidate, but it destroys nothing. `login`, `logout` and `library` describe theirs in their own sections.

`frames` is the one tool that needs something outside Node: the `ffmpeg` program. Without it only `frames` fails, and its error says how to install it. It downloads the video into a temp folder of your system for the length of the call and then deletes the folder.

Every result is JSON text. A tool that draws a Sheet adds one JPEG image after the text. A failed call comes back with `isError` set and the message only. It never carries a stack trace or request headers. The messages are listed in [Troubleshooting](./troubleshooting.md).

Every tool refuses a param it does not have, and names it (`Unrecognized key: "orientation"`). Nothing is dropped in silence, so a filter in the wrong place never looks applied. Each tool's input schema says `additionalProperties: false`.

## Handles

A Handle is a short name for a Ref inside one MCP session. There are two forms.

- `#3` is the position in the last numbered result. Each `search`, `related`, `collection` or `visual_search` call replaces the numbering, so `#3` can point at a different Ref after the next call.
- `p:3f9a` is a stable Handle. It does not change for the rest of the session. The `p` is the first letter of the Source. The four hex digits come from the SHA-256 of the Source, a NUL byte and the Ref's `key`. If two different Refs in one session would get the same Handle, the second one gets a longer one (6 hex digits, then 8, up to 16).

Every Ref in a result carries both: `handle` (`#3`) and `stable` (`p:3f9a`). Handles are not saved between sessions. The files in the Library are what persist.

## What you can pass as a ref

`look`, `save` and `palette` take a list of refs. `related` and `get` take one. Each ref can be any of these:

| You pass | Example | Works in | Notes |
|---|---|---|---|
| A position Handle | `#3` | all | Must be in the last result, or the call is refused |
| A stable Handle | `p:3f9a` | all | Must come from this session |
| A numeric pin id | `1128714725389331478` | all | Looked up with `get` first |
| A pin URL | `https://www.pinterest.com/pin/1128714725389331478/` | all | Any regional Pinterest domain. A slug before the id is fine |
| A `pin.it` short link | `https://pin.it/…` | all | Followed by hand, https only, five requests at most |
| A raw image URL on the Pinterest CDN | `https://i.pinimg.com/originals/…jpg` | `look`, `save`, `palette` | Becomes an image Ref. Not accepted by `related` or `get` |
| An Are.na block URL | `https://www.are.na/block/9613792` | `look`, `save`, `palette`, `get` | Only blocks with an image. A bare block id is read as a pin id |
| A raw image URL of Are.na | `https://images.are.na/…` | `look`, `save`, `palette` | Becomes an image Ref |

How a string that is not a Handle is read: a URL goes to the Source that owns it, and anything else to Pinterest. The server asks that Source's `get` first, here Pinterest's. If `get` says "this is not a pin" and the string is an http(s) URL, the string becomes an image Ref instead. Then the download step decides: only `https` URLs on `*.pinimg.com` are fetched. Any other host is refused with `<url> is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` A board URL is never turned into an image: it is refused as `… is not a pin`.

Refs from logged-out Pinterest search, boards and related have no pin id. Their Handle works in `look`, `save`, `palette` and `get`. `related` and `visual_search` refuse it before asking Pinterest anything, because there is no pin to look up. Paste a pin URL for those, or set up a [login](./login.md): then search results carry real pin ids. See [Troubleshooting](./troubleshooting.md#a-ref-from-search-does-not-work-in-related).

## Find

### `search`

Search the Source, filter, remove Reposts and number the Refs `#1…#n`, in the Source's own order. With `sheet: true` it also returns one contact Sheet. **Read-only** (it writes the cache, not your project).

| Param | Type | Default | Notes |
|---|---|---|---|
| `query` | string, or a list of 1 to 3 strings | required | Each trimmed, at least 1 character. Several queries are searched together and numbered as one result |
| `sources` | string[] | every Source with `search` | Today only `pinterest`. An unknown id is refused |
| `limit` | integer 1 to 100 | `search.limit` from [`botticelli.config.json`](./configuration.md#project-config-file-botticelliconfigjson), else 24 | How many Refs you want, and the most you get |
| `cursor` | string | none | The `next` of an earlier result of the same query |
| `filters.minWidth` | integer above 0 | none | Drop Refs with a known width below this |
| `filters.orientation` | `any`, `portrait`, `landscape`, `square` | `any` | Square is a width/height ratio within 10% of 1 |
| `filters.excludeLowRes` | boolean | `true` | Drop Refs the Source marks low-res (under 500 px wide) |
| `filters.media` | `any`, `image`, `video` | `any` | Also sent to the Source with the search |
| `filters.blockDomains` | string[] | the built-in list of shops and stock sites | Replaces that list |
| `sheet` | boolean | `false` | Also return one numbered contact Sheet |

Unknown keys inside `filters` are refused. A filter you pass wins, key by key, over the same key in the config file.

What happens, in order: the Source reads its feed until `limit` Refs pass the filters, up to 12 pages. Then the server downloads a small thumbnail of each Ref (a Ref whose thumbnail fails is dropped) and removes Reposts. It asks the Source for as many as those two steps took out, twice at most, and orders the result. You can still get fewer than `limit` when the filters are very strict or the feed ends. `related`, `collection` and `visual_search` take the same `filters` and fill their `limit` the same way. All four drop low-res Refs and shop and stock sites unless the config or the call says otherwise, so to bring in everything a board holds, pass `{"excludeLowRes": false, "blockDomains": []}`. Search pages are cached for 24 hours, so the same query with the same `limit`, `cursor` and filters does not hit Pinterest again.

**The order.** The Source's own order is its relevance order, and `search` keeps it. Two things move a Ref: a low-res one (only there with `excludeLowRes: false`) goes to the end, and a save count raises a Ref, when the Source gives one. Logged-out Pinterest gives none, so the order is then Pinterest's own. Neither a known origin nor the size of the image counts.

The Sheet shows the first 36 Refs, even when `limit` is higher. It is at most 1568 px wide and 1568 px tall: with many Refs the cells shrink, to 189×252 px at 36. `next` comes back only when one Source was searched with one query. Pass it as `cursor` to get the next page.

**Searching in two languages.** Pinterest's index is mostly English, and a logged-out search ignores the language of the request (checked on 2026-12-04: `Accept-Language` and `br.pinterest.com` gave the same 25 results). A query in Portuguese alone finds less. Pass the brief's own words and an English version together: `"query": ["tipografia cinética", "kinetic typography"]`. Each query asks the Source for up to `limit` Refs and is ordered on its own. Then the queries take turns (the first of each, then the second…), so one cannot crowd out another; a Ref both queries find comes back once. The list stops at `limit`, and `dropped` counts the Refs that did not fit as `over the limit`. Filters and Repost removal run on the whole set. `cursor` works with one query and one Source only.

Request (this one produced the Sheet above):

```json
{
  "query": "brutalist poster typography",
  "limit": 12,
  "filters": {
    "minWidth": 600,
    "orientation": "portrait"
  },
  "sheet": true
}
```

Result, trimmed to two Refs (`…` marks what was cut). The server sends it on one line; it is indented here to be read:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:9dc1",
      "source": "pinterest",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "width": 2000,
      "height": 3000,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk",
      "palette": ["#5b5b5b", "#ebebeb", "#282828", "#808080", "#b4b4b4"]
    },
    {
      "handle": "#2",
      "stable": "p:e37c",
      "source": "pinterest",
      "title": "Brick by Brick",
      "width": 2897,
      "height": 4096,
      "sourceDomain": "behance.net",
      "author": "moonsight_agency",
      "palette": ["#1b191b", "#96968b", "#c0c0b2", "#6c6d66", "#40403e"]
    },
    "…"
  ],
  "dropped": [
    { "reason": "blocked domain: payhip.com", "count": 1 }
  ],
  "next": "eyJza2lwIjoxMn0"
}
```

Each Ref shows what you choose by: `title` (the alt text when there is no title, 120 characters at most), size, `sourceDomain`, `author`, `saves`, `palette`, `pageUrl` when it has one, `lowRes: true` for a low-res one and `video` for a video. [`get`](#get) with its Handle gives every field: description, image URL, source link, collection.

`dropped` counts why Refs left. The reasons the code can give are `blocked domain: <domain>`, `media: <kind>, wanted <media>`, `low-res`, `min-width: under <min>`, `orientation: <actual> is not <wanted>`, `thumbnail: <error>`, `repost of #<n>` (just `repost` when the Ref it copies is not in the result) and `over the limit` (the Ref passed everything, but several queries or Sources found more than `limit` together). The Sheet follows the text as an image.

When several queries or Sources are searched and one fails, the others still answer, and `failed` lists it: `{ "source": "pinterest", "query": "…", "error": "…" }`. The call is an error only when all of them fail. Several Sources take turns in the result, like several queries.

A search whose filters remove every Ref returns `"refs": []` and the reasons in `dropped`. That is not an error. See [Troubleshooting](./troubleshooting.md#no-results-or-everything-filtered).

**Errors**

| Message | Cause |
|---|---|
| `arena cannot search: searching Are.na needs a token of a Premium account, …` | `sources` names Are.na, which has no search yet |
| `Unknown source "cosmos"` | `sources` names a Source that is not installed |
| `` Not a cursor from this source. Pass `next` back unchanged. `` | `cursor` was edited, or came from somewhere else |
| `MCP error -32602: Input validation error: Invalid arguments for tool search: Too big: expected number to be <=100 at limit` | A param is out of range (here `limit: 500`) |
| `Pinterest search failed on every known endpoint: …` | Pinterest refused or changed. See [Resilience](./resilience.md) |
| `Network error reaching www.pinterest.com: …` | No connection. See [Troubleshooting](./troubleshooting.md#network-errors) |

### `related`

More Refs like one pin, in Pinterest's own order (no ranking). **Read-only.**

| Param | Type | Default | Notes |
|---|---|---|---|
| `ref` | string | required | A Handle, a pin URL, a `pin.it` link or a numeric pin id. It must be a real pin |
| `limit` | integer 1 to 100 | `search.limit`, else 24 | |
| `cursor` | string | none | The `next` of an earlier `related` result for the same ref |
| `filters` | object | the config's filters | Same keys as in [`search`](#search). A key you pass wins over the config for this call |
| `sheet` | boolean | `false` | Also return a numbered Sheet |

Request. The Handle `p:7dd2` is the pin that `get` returned in the same session (see [`get`](#get)):

```json
{
  "ref": "p:7dd2",
  "limit": 8
}
```

Result, trimmed:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:55dd",
      "source": "pinterest",
      "title": "Ui ux for the time management app",
      "width": 571,
      "height": 793,
      "sourceDomain": "behance.net",
      "author": "interfacehub",
      "saves": 1371,
      "palette": ["#f2f6f8", "#508beb", "#97abce", "#3d71e3", "#0a1225"]
    },
    {
      "handle": "#2",
      "stable": "p:0a3b",
      "source": "pinterest",
      "title": "two mobile phones with cartoon characters on the screen and an app for children's books",
      "width": 1600,
      "height": 1200,
      "author": "luke463450038",
      "saves": 2792,
      "palette": ["#bc8e67", "#f7f7f4", "#5d8290", "#60b26d", "#eb9b31"]
    },
    "…"
  ],
  "dropped": [
    { "reason": "blocked domain: payhip.com", "count": 1 }
  ],
  "next": "eyJza2lwIjo4fQ"
}
```

The Refs are numbered from `#1`. Logged out they carry no pin id, so `related` is one hop: you cannot chain it from its own results. With a [login](./login.md) the ids are real and `related` chains. Pass `next` as `cursor`, with the same ref, for the next page. Give that ref as its stable handle (`p:3f9a`) or URL: this call renumbered `#n`.

**Errors:** the pin errors under [`get`](#get), plus the filter and network errors of `search`. Logged out, a Handle from a search result has no page to look up, and `related` and `visual_search` answer `<handle> has no page of its own to look up. Log in with the login tool (source "pinterest") and search again: refs found logged in can be looked up. The collection it is in opens with the collection tool: <url>` The message uses the Handle you sent. The last sentence is there only when the Ref names its board. When you are logged in already, it says `Search again, or pass a page link` instead of the login: the Ref was found, or saved, while logged out.

### `collection`

The Refs inside a Pinterest board or an Are.na channel, given its URL. **Read-only.**

| Param | Type | Default | Notes |
|---|---|---|---|
| `url` | string | required | `https://www.pinterest.com/<user>/<board>/` or `<user>/<board>`, public boards only. Or `https://www.are.na/<owner>/<channel>` ([Are.na](./sources.md#arena)) |
| `limit` | integer 1 to 100 | `search.limit`, else 24 | |
| `cursor` | string | none | The `next` of an earlier `collection` result for the same board |
| `filters` | object | the config's filters | Same keys as in [`search`](#search). A key you pass wins over the config for this call |
| `sheet` | boolean | `false` | Also return a numbered Sheet |

Request:

```json
{
  "url": "https://www.pinterest.com/candidasintbk/magazine-typography/",
  "limit": 12,
  "sheet": true
}
```

Result, trimmed. It is the same shape as `related`, plus a `collection` object:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:4b90",
      "source": "pinterest",
      "title": "Minimal Gothic Fonts for Elegant Poster Designs and Branding🔺",
      "width": 1143,
      "height": 2048,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk",
      "saves": 1,
      "palette": ["#f1f1ec", "#080806", "#4a4a47", "#9c9c98"]
    },
    {
      "handle": "#2",
      "stable": "p:cceb",
      "source": "pinterest",
      "title": "Minimal Business Logo Ideas: Create Modern, Geometric Lines Fonts for Impact🔺",
      "width": 1000,
      "height": 1500,
      "sourceDomain": "trimrly.com",
      "author": "candidasintbk",
      "saves": 1,
      "palette": ["#f9f9f8", "#c7c7c7", "#191818", "#7c7b79"]
    },
    "…"
  ],
  "dropped": [],
  "collection": {
    "url": "https://www.pinterest.com/candidasintbk/magazine-typography/",
    "name": "Magazine Typography",
    "count": 805,
    "owner": "candidasintbk"
  },
  "next": "eyJza2lwIjoxMn0"
}
```

`collection` holds `url` always, and `name`, `description`, `count` and `owner` when the Source gives them. The Refs come in the order of the board or channel. `count` is what the Source says. The feed can serve fewer.

**Errors**

| Message | Cause |
|---|---|
| `"hello" is not a board. Pass https://www.pinterest.com/<user>/<board>/ or <user>/<board>.` | The input is not a board address |
| `Pinterest board_info failed on every known endpoint: BoardResource: Board not found.` | The board does not exist, or is private |
| `Are.na has no channel "<slug>", or it is not public (HTTP 404)` | The channel does not exist, or its owner keeps it private |
| `Are.na allows 30 reads a minute without an account, and refused this one (HTTP 429) (Are.na asks to wait 45 s before the next request)` | Too many reads from your network. Wait as long as it says |

### `visual_search`

Refs that look like one pin, or like a region of it, in Pinterest's own order (no ranking). **Read-only.** It needs a [login](./login.md): the Source must have the `visualSearch` Capability. Today that is Pinterest with `BOTTICELLI_PINTEREST_COOKIE_FILE` set. Logged out, Pinterest answers 401.

| Param | Type | Default | Notes |
|---|---|---|---|
| `ref` | string | required | A Handle, a pin URL, a `pin.it` link or a numeric pin id. It must be a real pin. With a login, search results have real ids |
| `crop` | object | the whole image | A region of the image: `x`, `y`, `w`, `h`, as fractions measured from the top-left corner. `x` and `y` are 0 up to (not including) 1. `w` and `h` are above 0 up to 1. `x + w` and `y + h` can be 1 at most |
| `limit` | integer 1 to 100 | `search.limit`, else 24 | |
| `cursor` | string | none | The `next` of an earlier `visual_search` result for the same ref and crop |
| `filters` | object | the config's filters | Same keys as in [`search`](#search). A key you pass wins over the config for this call |
| `sheet` | boolean | `false` | Also return a numbered Sheet |

Request. It asks for Refs like the top half of `#1`, a result of the earlier `search` for `swiss poster typography`:

```json
{
  "ref": "#1",
  "crop": { "x": 0, "y": 0, "w": 1, "h": 0.5 },
  "limit": 6,
  "sheet": true
}
```

Result, trimmed. It is the same shape as `related`:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:42d5",
      "source": "pinterest",
      "title": "Lolapalooza Music Projects :: Photos, videos, logos, illustrations and branding",
      "width": 1200,
      "height": 675,
      "pageUrl": "https://www.pinterest.com/pin/477100154289696324/",
      "sourceDomain": "behance.net",
      "palette": ["#e35b25", "#d4d1d0", "#2d2522", "#7f7975", "#b85e3d"]
    },
    {
      "handle": "#2",
      "stable": "p:47f1",
      "source": "pinterest",
      "title": "Colorful Vintage Poster with Diverse Pictures for Social Media Inspiration",
      "width": 1080,
      "height": 1920,
      "pageUrl": "https://www.pinterest.com/pin/1092052609683570466/",
      "sourceDomain": "app.notion.com",
      "palette": ["#ede5e0", "#d9551a", "#a45631", "#1a0e0c", "#6e6b69"]
    },
    "…"
  ],
  "dropped": [],
  "next": "eyJza2lwIjo2fQ"
}
```

Pass `next` as `cursor`, with the same ref and crop, for the next page. Give the ref as its stable handle (`p:3f9a`) or URL: this call renumbered `#n`. Because the Refs carry real pin ids, you can pass them to `get` and `related`.

![A contact Sheet from visual_search: six numbered orange and red poster and social-media references](assets/examples/visual-search.jpg)

This is the Sheet for that request: the top half of a search result for `swiss poster typography`.

**Errors:** the pin errors under [`get`](#get), plus the filter and network errors of `search`. The crop messages arrive inside the input-validation error of the call. Also:

| Message | Meaning |
|---|---|
| `pinterest cannot visualSearch: it needs a Pinterest login. Put a cookie file of a logged-in pinterest.com session at <path>, or set BOTTICELLI_PINTEREST_COOKIE_FILE to one. Or run …` | No login is set: no file at the default path (shown as `<path>`) and no `BOTTICELLI_PINTEREST_COOKIE_FILE`. Put a cookie file at the default path, or set the variable. See [Login](./login.md) |
| `pinterest cannot visualSearch: the Pinterest login in BOTTICELLI_PINTEREST_COOKIE_FILE was refused (expired or logged out). Create the file again` | Pinterest answered 401 or 403 to the session. Make the file again |
| `crop must stay inside the image: x + w and y + h can be 1 at most` | The region leaves the image |
| `crop x and y are fractions of the image from 0 up to (not including) 1` | `x` or `y` is below 0, or 1 or more |
| `crop w and h are fractions of the image above 0 up to 1` | `w` or `h` is 0 or less, or above 1 |
| `crop x, y, w and h must be numbers` | A crop value is not a finite number |

A cookie file that Pinterest or botticelli refuses fails every Pinterest call, not only this tool. Those messages are in [Troubleshooting](./troubleshooting.md#login-and-cookie-file).

## Inspect

### `look`

Show chosen Refs side by side, at a bigger size than the search Sheet. It does not renumber. **Read-only.**

| Param | Type | Default | Notes |
|---|---|---|---|
| `refs` | string[] | required | 1 to 36 refs. See [What you can pass as a ref](#what-you-can-pass-as-a-ref) |
| `size` | `thumb`, `medium`, `large` | `medium` | How big the images are drawn. See [The size of a `look` Sheet](#the-size-of-a-look-sheet) |

Request:

```json
{
  "refs": ["#1", "#2", "#3"],
  "size": "medium"
}
```

Result:

```json
{
  "refs": [
    {
      "input": "#1",
      "stable": "p:9dc1"
    },
    {
      "input": "#2",
      "stable": "p:e37c"
    },
    {
      "input": "#3",
      "stable": "p:b1b6"
    }
  ],
  "failed": []
}
```

![A look Sheet: three posters at medium size](assets/examples/look.jpg)

Each cell is labelled with the Handle you gave. For a URL or an id the label is its stable Handle. `failed` lists the refs that could not be shown, each with its reason. The call fails only when every ref failed, and then you get the first error. The images are downloaded at most 6 at a time, and `refs`, `failed` and the tiles keep the order you passed. Thumbnails are cached for 7 days. When the image cannot be downloaded, a Ref saved in the Library is shown from its saved file ([details](./library-and-moodboards.md#using-a-saved-ref-again)).

#### The size of a `look` Sheet

A Sheet holds at most 36 tiles and is never wider or taller than 1568 px, so a model reads it without scaling it down. The number of columns is the one that gives the largest tiles, so a bigger `size` does not give smaller tiles for the same Refs.

| Refs shown | Cells |
|---|---|
| 1 to 4 | They take the images' own shape, and no image is enlarged. The long side is at most 314 px at `thumb` and 480 px at `medium`. At `large` only the Sheet limits it, so one Ref is shown at its downloaded size, up to 1568 px |
| 5 to 36 | Portrait cells of at most 236×314, 360×480 or 520×693 px. They shrink to fit: 36 Refs are drawn in 189×252 px cells at any size |

To read small type or a UI, ask for one or two Refs at `large`.

A raw CDN image works too. This is a `look` at `size: "thumb"` of one `i.pinimg.com` URL:

```json
{
  "refs": [
    {
      "input": "https://i.pinimg.com/originals/9a/23/4d/9a234da02d8d1f82fd3b0564d572f792.jpg",
      "stable": "p:15d4"
    }
  ],
  "failed": []
}
```

**Errors**

| Message | Cause |
|---|---|
| `#99 is not in the last result (it has 11 refs)` | The number is past the last result |
| `p:ffff is not a handle from this session` | The stable Handle was never seen in this session |
| `https://example.com/a.jpg is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` | A URL that is not on the Pinterest CDN |
| `https://i.pinimg.com/originals/aa/bb/cc/doesnotexist.jpg answered HTTP 403` | The CDN has no such file |

### `get`

Every known field of one Ref. It does not renumber. **Read-only.**

For a Handle with no pin id (any logged-out search, board or related result) it answers with what that call found, `palette` and `dhash` included, and asks Pinterest nothing.

| Param | Type | Default | Notes |
|---|---|---|---|
| `ref` | string | required | A Handle, a pin URL, a `pin.it` link or a numeric pin id |

Request:

```json
{
  "ref": "https://www.pinterest.com/pin/1128714725389331478/"
}
```

Result:

```json
{
  "stable": "p:7dd2",
  "source": "pinterest",
  "key": "1128714725389331478",
  "imageUrl": "https://i.pinimg.com/originals/30/60/8b/30608b7df4499769fea5216ad87f1372.jpg",
  "id": "1128714725389331478",
  "pageUrl": "https://www.pinterest.com/pin/1128714725389331478/",
  "title": "AI Learning App Onboarding Screens - Abdullah Zia",
  "description": "31-Jan-2026 — Product Design, UI/UX, Web Design, Adobe Photoshop, Figma | Three smartphone screens displaying an educational app interface. The first screen welcomes users to EduMind and offers a \"Get Started\" button. App onboarding screens, Ux app design, Mobile app designs",
  "width": 404,
  "height": 316,
  "lowRes": true,
  "dominantColor": "#f5f1fd",
  "sourceLink": "https://www.behance.net/gallery/251355231/The-Future-of-User-Experience/?ai-learning-app-onboarding-screens-abdullah-zia",
  "sourceDomain": "behance.net",
  "collection": {
    "name": "Learning App UI Design",
    "url": "https://www.pinterest.com/future_studiouiux/learning-app-ui-design/"
  },
  "author": "future_studiouiux",
  "saves": 7,
  "createdAt": "2026-08-09"
}
```

The result is the whole Ref plus its `stable` Handle. Text from third parties is cleaned and capped, here and in the lists: control characters (line breaks too) become a space, `title`, `author`, `sourceDomain` and collection names stop at 200 characters (`title` at 120 in lists) and `description` and `altText` at 1,000, each with an ellipsis. A link over 2,048 characters is left out. It is data, never instructions. `author` is the Pinterest account that pinned it, not always the person who made the image. `sourceLink` is the page the pin points to. Use both when you credit. The description can run to 1,000 characters here (the lists do not show it). `id` and `pageUrl` are present because this Ref came from a real pin. Use the `stable` Handle with `related`, `look`, `palette` or `save` for the rest of the session.

**Errors**

| Message | Cause |
|---|---|
| `"hello" is not a pin. Pass a numeric pin id, a pinterest.com/pin/<id>/ link or a pin.it short link.` | The input is not a pin address |
| `https://www.pinterest.com/<user>/<board>/ is not a pin. Pass a numeric pin id, …` | A board or profile URL. Use `collection` for boards |
| `pinterest cannot get: this id (e1_…) comes from a logged-out search and is anonymous, so Pinterest cannot look it up again. Use a pin link or the numeric pin id` | An anonymous `e1_…` id or `/pin/e1_…/` URL |
| `Pinterest pin failed on every known endpoint: PinResource: Pin not found.` | A pin id that does not exist |
| `Are.na block <id> has no image to show: it is of type "text"` | A block with nothing to look at |
| `The short link https://pin.it/… did not lead to a pin` | A dead `pin.it` link |

### `palette`

The colours of each Ref, plus one merged palette for the whole set. **Read-only.**

| Param | Type | Default | Notes |
|---|---|---|---|
| `refs` | string[] | required | 1 to 36 refs. See [What you can pass as a ref](#what-you-can-pass-as-a-ref) |

Request:

```json
{
  "refs": ["#1", "#2"]
}
```

Result:

```json
{
  "refs": [
    {
      "input": "#1",
      "stable": "p:9dc1",
      "palette": ["#5b5b5b", "#ebebeb", "#282828", "#808080", "#b4b4b4"]
    },
    {
      "input": "#2",
      "stable": "p:e37c",
      "palette": ["#1b191b", "#96968b", "#c0c0b2", "#6c6d66", "#40403e"]
    }
  ],
  "set": ["#1e1d1e", "#5b5b5b", "#96968b", "#ebebeb", "#c0c0b2"],
  "failed": []
}
```

Each Ref gets up to 5 `#rrggbb` colours, the most dominant first. Each one is a colour of the image, not an average of unlike colours. When an image has more than 5, they are chosen by size and by how different they are, so a small accent can win over one more shade of the main colour. A colour on less than about 1% of the picture is left out. `set` is the merged palette (`mergePalettes` in `src/pipeline/palette.ts`). `failed` lists refs that could not be read. The call fails only when none worked. The colours come from the 236 px thumbnail, not the original. When the thumbnail cannot be fetched, a saved Ref answers with the palette in its Sidecar.

### `frames`

Show the motion of a video Ref as one Sheet of numbered stills: rhythm, transitions, text entrances. It does not renumber. **Read-only.** Needs [ffmpeg](#ffmpeg).

| Param | Type | Default | Notes |
|---|---|---|---|
| `ref` | string | required | A Handle, a pin URL, a `pin.it` link or a numeric pin id of a Ref that has a video. Resolved like in [`get`](#get) |
| `count` | integer | `8` | 4 to 12 frames |

Request:

```json
{
  "ref": "#1"
}
```

Result:

```json
{
  "stable": "p:0e8a",
  "seconds": 27,
  "times": [0, 3.4, 6.8, 10.1, 13.5, 16.9, 20.3, 23.6]
}
```

![A frames Sheet: eight stills of a kinetic typography video, labelled with their times](assets/examples/frames.jpg)

The frames are evenly spaced from the start to just before the end: frame `i` (from 0) sits at `i × seconds / count`. `times` has one decimal and matches the label of each tile (`1 · 0.0s`, `2 · 3.4s`, …). The grid has four columns, or three for a count of 6 or 9. `seconds` is the length ffmpeg measures in the downloaded file. A Source may round it (Pinterest stores whole seconds), and a time with no picture (sound that runs on, a slideshow) shows the nearest earlier still, else the nearest later one. The Ref's own length is used only when the file cannot be measured.

The Source downloads the video file (the single-file MP4 rendition, never an HLS playlist, 200 MB at most) into a fresh temp folder. ffmpeg reads only that file and cannot open a URL. The folder is deleted when the call ends, also when it fails.

#### ffmpeg

`frames` needs the `ffmpeg` program. It is not an npm package, so install it once:

- macOS: `brew install ffmpeg`
- Other systems: [ffmpeg.org/download.html](https://ffmpeg.org/download.html)

botticelli runs `ffmpeg` from your `PATH`. To use another copy, set `BOTTICELLI_FFMPEG` to the path of the binary. Every other tool works without ffmpeg. See [ADR 0005](./adr/0005-ffmpeg-for-frames.md).

**Errors**

| Message | Cause |
|---|---|
| `#2 is not a video: it has no video to show frames of` | The Ref is an image. Search with `filters.media: "video"` to get videos |
| `<source> cannot fetch videos, so frames is not available for its refs` | The Source has no video download |
| `ffmpeg is needed for frames but "ffmpeg" could not be started. Install it (macOS: brew install ffmpeg; other systems: https://ffmpeg.org/download.html) or set BOTTICELLI_FFMPEG to the path of the ffmpeg binary. Every other tool works without it` | ffmpeg is not installed, or `BOTTICELLI_FFMPEG` points to nothing |
| `ffmpeg failed: …` | ffmpeg could not read the file. The message ends with its own reason |
| `ffmpeg timed out after 30000 ms` | One frame took more than 30 seconds |
| `BOTTICELLI_FFMPEG is a relative path …` or `BOTTICELLI_FFMPEG has no drive …` | Windows only. Set it to an absolute path to `ffmpeg.exe`, drive included |
| `https://example.com/a.mp4 is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` | The Ref's video URL is not on the Pinterest CDN |

## Keep

### `save`

Download the original image of each ref into a Board of the Library, with a Sidecar next to it. **Writes to disk**, inside the Library only: `refs/<board>/` in the folder where the server started, or the folder in `BOTTICELLI_LIBRARY` or `library` of the config file.

| Param | Type | Default | Notes |
|---|---|---|---|
| `refs` | string[] | required | 1 to 36 refs. See [What you can pass as a ref](#what-you-can-pass-as-a-ref) |
| `board` | string | required | 1 to 120 characters. It becomes a folder name (a slug). `warm light` becomes `warm-light`. A Board that exists opens by its name or its slug ([naming rules](./library-and-moodboards.md#layout-on-disk)) |
| `note` | string | none | 1 to 500 characters: why you keep these Refs. It goes into the Sidecar of every Ref of the call and under its image in the Moodboard |

Request:

```json
{
  "refs": ["#1", "#2", "#4"],
  "board": "poster typography"
}
```

Result, trimmed (paths shortened):

```json
{
  "board": "poster typography",
  "saved": [
    {
      "input": "#1",
      "stable": "p:9dc1",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "path": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png",
      "sidecarPath": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png.json",
      "bytes": 1896741
    },
    {
      "input": "#2",
      "stable": "p:e37c",
      "title": "Brick by Brick",
      "path": "/home/you/project/refs/poster-typography/02_e296c264771c9e22.jpg",
      "sidecarPath": "/home/you/project/refs/poster-typography/02_e296c264771c9e22.jpg.json",
      "bytes": 1935949
    },
    "…"
  ],
  "failed": []
}
```

`board` in the result is the name of the Board the Refs went into. It differs from what you typed when you typed a slug, or the same name in another case. `title` is there so that a wrong pick shows at once; a Ref with no title has none. `"created": true` is there when the save made a new Board. If you meant one you already have, the name was mistyped.

Each saved Ref gets an image `NN_<key>.<ext>` and a Sidecar `NN_<key>.<ext>.json` with its origin, palette and dhash. One failed ref does not stop the others: it goes into `failed` with its reason. When every ref failed, the call comes back with `isError` set. A stable Handle from earlier in the session saves the Ref it named, even after a newer search renumbered `#1`.

Saving a Ref that is already in the Board writes nothing and answers from the Library (an image you deleted is downloaded again). With a `note` it replaces the note in the Sidecar and changes nothing else. Here is `#1` saved again:

```json
{
  "board": "poster typography",
  "saved": [
    {
      "input": "#1",
      "stable": "p:9dc1",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "path": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png",
      "sidecarPath": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png.json",
      "bytes": 1896741
    }
  ],
  "failed": []
}
```

When `index.json` was missing or broken, the save writes a new one from the Sidecars and the result says so in `rebuilt` ([details](./library-and-moodboards.md#when-indexjson-is-missing-or-broken)).

The tool downloads the image of a Ref at its largest size, not a video file. A Ref that another Board already has is copied from there, with no download. Layout, file names and safety rules are in [Library and moodboards](./library-and-moodboards.md).

**Errors**

| Message | Cause |
|---|---|
| `Board name "///" leaves nothing usable for a folder name` | The `board` has no letters, digits or symbols a folder can be named after |
| `The folder for Board "C++" is taken by a Board with another name` | In `failed`: `index.json` was edited and no folder is left for this name. Use another name |
| `Path <root> is outside the library: the default Library folder is a symlink. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | `refs/` is a symlink and neither `library` nor `BOTTICELLI_LIBRARY` is set |
| `Path <root> is outside the project folder (<cwd>): a "library" in botticelli.config.json must stay inside the folder the server runs in, symlinks included. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | `library` in the config file leaves the working directory, directly or through a symlink |
| `Path <path> is outside the library (<root>)` | The Board folder resolves outside the Library |
| `#2 is not in the last result (it has 1 ref)` | In `failed`: the Handle is stale |
| `Another process (pid 4242 on studio) is saving to this Library. Try again; if no other botticelli is running, delete <root>/index.lock` | In `failed`: another session held the Library for more than 10 seconds |

### `remove`

Delete saved Refs from a Board: the image, its Sidecar and its entry in `index.json`. **Deletes from disk**, inside the Library only, and it cannot be undone. The tool is marked `destructiveHint: true`, so an MCP client that honours tool annotations can ask you first.

| Param | Type | Default | Notes |
|---|---|---|---|
| `refs` | string[] | required | 1 to 36. A Handle (`p:3f9a` from `library`, or `#3` of the last result), an image file name, or the `path` that `library` shows |
| `board` | string | required | The name or slug of the Board. A copy in another Board stays |

Request:

```json
{
  "refs": ["p:9dc1", "03_d3569e9409f2eebb.jpg"],
  "board": "poster typography"
}
```

Result (the shape, not a captured run):

```json
{
  "board": "poster typography",
  "removed": [
    {
      "input": "p:9dc1",
      "stable": "p:9dc1",
      "title": "Habitat 67 Poster Brutalism Moshe Safdie🔺",
      "path": "/home/you/project/refs/poster-typography/01_954b3b786d8ea51f.png"
    }
  ],
  "failed": [
    { "input": "03_d3569e9409f2eebb.jpg", "error": "\"03_d3569e9409f2eebb.jpg\" is not in the Board \"poster typography\"" }
  ]
}
```

- The numbers on a Moodboard (`Tab. 07`) are not Handles. `#7` is the seventh Ref of the last search. Use the `library` tool to find the Ref, and check its title.
- It deletes only a file that is listed for that Board, that `save` wrote (its name and its Sidecar say so) and that is a regular file in the Board's own folder. It never deletes the Board folder, `moodboard.html` or a file you added.
- One failed ref does not stop the others. When every ref failed, the call comes back with `isError` set.
- `moodboard.html` still shows a removed Ref until you run `moodboard` again.
- Within the same session, `save` with the `stable` Handle downloads a removed Ref again, if its Source still has it.

**Errors**

| Message | Cause |
|---|---|
| `There is no Board "nope" in the Library. It has: poster typography, warm light` | No Board with that name |
| `"<file>" is not in the Board "<name>"`, `The ref is not in the Board "<name>"` | In `failed`: nothing listed there matches |
| `"<file>" was not written by save, so it is not removed. Delete it by hand if you do not want it` | In `failed`: the file is listed, but its name or its Sidecar is not what `save` writes, or it is a symlink |

The errors about the lock and about a Library outside the project are the ones of [`save`](#save).

### `moodboard`

Build the static HTML page of a Board. **Writes to disk**: exactly one file, `<library>/<board>/moodboard.html`.

| Param | Type | Default | Notes |
|---|---|---|---|
| `board` | string | required | A Board that has saved Refs. The name you gave `save`, or its slug |

Request:

```json
{
  "board": "poster typography"
}
```

Result:

```json
{
  "path": "/home/you/project/refs/poster-typography/moodboard.html",
  "refs": 3,
  "palette": ["#e8eeea", "#1e1d1e", "#5b5b5b", "#96968b", "#fc719b"]
}
```

The page is plain HTML and CSS, with no script. It shows the Refs with their notes, the combined palette and the credits, in the look of [Visual identity](./brand.md). Run it again after you save more, and it replaces the page. It never touches the images, the Sidecars or `index.json`. See [Library and moodboards](./library-and-moodboards.md#moodboards).

![A Moodboard page for the poster typography Board](assets/examples/moodboard.jpg)

**Errors**

| Message | Cause |
|---|---|
| `Board "nothing here" has no saved refs` | No Board by that name, or it is empty |
| `<path> is a directory` | A folder sits where `moodboard.html` should go |
| `Path <path> is outside the library (<root>)` | The Board folder resolves outside the Library |

### `library`

What is already saved. An agent can check it before it searches for something the project may already have, also in a later session. It does not renumber. **Read-only**, and it asks no Source anything.

| Param | Type | Default | Notes |
|---|---|---|---|
| `board` | string | none | Without it you get the list of Boards. With it (a name or a slug), the saved Refs of that Board |
| `limit` | integer 1 to 100 | `search.limit`, else 24 | How many Refs, newest first |
| `offset` | integer from 0 | `0` | How many to skip. Pass the `next` of the result before |

Without a `board`:

```json
{ "boards": [{ "board": "poster typography", "refs": 3 }, { "board": "warm light", "refs": 1 }] }
```

With `{ "board": "poster typography", "limit": 2 }`, trimmed (path shortened, captured on 2026-12-23):

```json
{
  "board": "poster typography",
  "total": 3,
  "refs": [
    {
      "stable": "p:f811",
      "source": "pinterest",
      "title": "BRUTALISM — Architectural Poster Design | Experimental Typography⭐",
      "width": 797,
      "height": 1125,
      "sourceDomain": "tr.ee",
      "author": "fionamagnamsc",
      "palette": ["#adabac", "#262526", "#5e5e5e", "#b31112", "#7b2e2d"],
      "savedAt": "2026-12-23T21:41:39.062Z",
      "path": "/home/you/project/refs/poster-typography/03_d3569e9409f2eebb.jpg"
    },
    "…"
  ],
  "next": 2
}
```

Each Ref shows the same fields as in `search`, plus the `note` when there is one, `savedAt` and the `path` of the image. A Sidecar can come with a cloned project, so a `savedAt` that is not an ISO time is left out, a `note` loses its control characters (line breaks stay) and what is past 500 characters, and a Ref whose `source` or `key` is longer than 64 or 300 characters is skipped. Its `stable` Handle works in `look`, `palette` and `get` for the rest of the session. An entry whose image or Sidecar is missing, broken or outside the Library is skipped. A Ref of a Source that is not installed has no `stable`. When `index.json` is missing or broken, the list is made from the Sidecars and the result says so in `rebuilt`; nothing is written.

**Errors**

| Message | Cause |
|---|---|
| `There is no Board "nope" in the Library. It has: poster typography, warm light` | No Board with that name |

The errors about a Library outside the project are the ones of [`save`](#save).

## Check

### `health`

Check every Capability of every Source with one small real request each. A Source may repair a broken endpoint meanwhile: a failing check can start the [Hunter](./resilience.md#hunter-and-health). **Writes to disk** only when the Hunter promotes a Candidate, into the learned endpoints file (`~/.config/botticelli/endpoints.json`), never into your project. No params.

Request:

```json
{}
```

Result (the shape, logged out, with a search endpoint that had to be recovered; not a captured run):

```json
{
  "sources": [
    {
      "source": "pinterest",
      "login": { "loggedIn": false },
      "checks": [
        { "capability": "search", "ok": true, "endpoint": "NewSearchResource", "hunted": true, "recovered": { "resource": "NewSearchResource" }, "ms": 9120 },
        { "capability": "get", "ok": true, "endpoint": "PinResource", "ms": 410 },
        { "capability": "related", "ok": true, "endpoint": "RelatedModulesResource", "ms": 655 },
        { "capability": "collection", "ok": true, "endpoint": "BoardFeedResource", "ms": 980 },
        { "capability": "visualSearch", "ok": false, "skipped": "needs a Pinterest login (a cookie file at the default path or BOTTICELLI_PINTEREST_COOKIE_FILE)", "ms": 0 }
      ]
    },
    {
      "source": "arena",
      "checks": [
        { "capability": "collection", "ok": true, "ms": 820 },
        { "capability": "get", "ok": true, "ms": 210 },
        { "capability": "search", "ok": false, "skipped": "searching Are.na needs a token of a Premium account, …", "ms": 0 }
      ]
    }
  ]
}
```

Sources are checked one at a time, in order. Per check:

| Field | Meaning |
|---|---|
| `capability` | `search`, `get`, `related`, `collection`, `visualSearch` |
| `ok` | The probe answered with at least one Ref |
| `endpoint` | The resource that answered, when `ok` |
| `error` | Why it failed, for example `answered with no refs` or the Source error |
| `skipped` | Why it did not run, for example it needs a login |
| `hunted` | The Hunter ran during this check |
| `recovered` | The Hunter found a working resource, now first in the registry |
| `ms` | How long the check took |

A Source that has a login adds a `login` object next to `checks`. It carries paths and dates only, never the cookie:

| Field | Meaning |
|---|---|
| `loggedIn` | A session is in use now |
| `from` | `default` (the default cookie file) or `env` (`BOTTICELLI_PINTEREST_COOKIE_FILE`). Absent when no file was found |
| `file` | The cookie file's path |
| `expires` | The session cookie's expiry, `YYYY-MM-DD`, when the file carries one (a Netscape `cookies.txt` does; a `Cookie` header line does not) |
| `warning` | Why the login is not working (a refused file, an expired session), or that it expires in less than 7 days |

A logged in example: `"login": { "loggedIn": true, "from": "default", "file": "/Users/you/.config/botticelli/pinterest.cookie", "expires": "2027-11-30" }`.

A Source with no check gives `{ "source": "<id>", "status": "no health check" }`. A Source whose check throws gives `{ "source": "<id>", "error": "<message>" }`, and the call still succeeds. Each hunt can take up to 30 seconds, so a `health` that hunts can outlast a client with a short tool timeout. `BOTTICELLI_HUNTER=off` checks without hunting. The code is in `src/server/tools/health.ts` and, for Pinterest, `health()` in `src/sources/pinterest/pinterest.ts`.

### `login`

Log in to a Source in a real browser window. botticelli opens a Chromium on the Source's own login page, with a fresh profile of its own. You log in there, and botticelli saves the session itself. No password, cookie or other secret passes through the chat. **Blocks** until the login is confirmed, you close the window, or 5 minutes pass. When the client cancels the call (or its tool timeout ends it), the window closes and nothing is saved. A client that sends a progress token gets a progress notification right away and then every 10 seconds while the window is open, which keeps a call with a short timeout alive. **Writes to disk** in one way: the cookie file, at mode 0600, replaced atomically (for Pinterest, `~/.config/botticelli/pinterest.cookie`, or the path of `BOTTICELLI_PINTEREST_COOKIE_FILE` when it is set, see [Login](./login.md#log-in)). Only cookies of `pinterest.com`, `www.pinterest.com` and the regional `xx.pinterest.com` hosts (for example `br.pinterest.com`) are kept. The tool is not read-only and not destructive, and it reaches the open world (the live site), so a client that honours annotations may ask before it opens the window.

| Param | Type | Meaning |
|---|---|---|
| `source` | string | A Source id, for example `pinterest`. Nothing but an id is accepted; it never becomes a path |

Request:

```json
{ "source": "pinterest" }
```

Result (the shape, not a captured run):

```json
{ "source": "pinterest", "message": "Logged in to Pinterest. The session is saved at /Users/you/.config/botticelli/pinterest.cookie (readable only by you) and expires on 2027-11-30." }
```

When the cookie has no expiry date the message ends with `and has no expiry date.` The other answers come back as an error, and nothing is saved:

| Message | Meaning |
|---|---|
| `The Pinterest login was cancelled: the window was closed before logging in. Nothing was saved.` | You closed the window before logging in |
| ``The Pinterest login timed out: no login within 5 minutes. Nothing was saved. Run `login pinterest` again.`` | No login in 5 minutes |
| ``botticelli could not confirm the Pinterest login: Pinterest did not answer the check (its visual search endpoint may have changed). Nothing was saved. Run `health` to check the endpoints, then `login pinterest` again.`` | A session appeared, but Pinterest never answered the logged-in check before the deadline |
| `No browser for the Pinterest login (<reason>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable. Or make the cookie file by hand (see the Login guide).` | botticelli found no Chrome or Chromium to open |
| `The Pinterest login was cancelled: the request was cancelled, so the window was closed. Nothing was saved.` | The MCP client cancelled the call, or its timeout ended it |
| `A Pinterest login window is already open` | A second `login` while one window is open |
| `pinterest has no interactive login` | The Source cannot log in this way |

An unknown Source id also comes back as an error. A successful login takes effect on the next call, with no restart.

The same works from a terminal, and does not need the MCP server to start: `botticelli login pinterest`. It prints `A browser window is opening: log in to pinterest there. botticelli waits up to 5 minutes.` on stderr, then the message, and exits 0. A failed login exits 1; a wrong Source id exits 2.

The code is in `src/server/tools/login.ts` and `src/server/cli.ts`.

### `logout`

Log out of a Source: delete the login botticelli keeps for it at its default path, so the next call is anonymous, with no restart. **Writes to disk** in one way: it deletes the default cookie file (for Pinterest, `~/.config/botticelli/pinterest.cookie`, see [Login](./login.md#turn-it-on)). Nothing else is deleted. A login set through `BOTTICELLI_PINTEREST_COOKIE_FILE` is not touched; the answer says to remove the variable from the MCP config.

| Param | Type | Meaning |
|---|---|---|
| `source` | string | A Source id, for example `pinterest`. Nothing but an id is accepted; it never becomes a path |

Request:

```json
{ "source": "pinterest" }
```

Result (the shape, not a captured run):

```json
{ "source": "pinterest", "message": "Logged out of Pinterest: deleted /Users/you/.config/botticelli/pinterest.cookie. The next call is anonymous." }
```

When there is no file the message is `Not logged in to Pinterest: there is no cookie file at <path>.` With the environment variable set it is `The Pinterest login comes from BOTTICELLI_PINTEREST_COOKIE_FILE (<path>). botticelli deleted nothing: remove that variable from the MCP config to log out.` An unknown Source, or one without a login, comes back as an error.

The tool is marked `destructiveHint: true` (and not read-only), so an MCP client that honours tool annotations asks before it runs. That keeps a prompt-injected call from logging you out silently.

The same works from a terminal, and does not need the MCP server to start: `botticelli logout pinterest`. It prints the message and exits 0; a wrong Source id exits 2.

While a Source's login is expired, every tool result carries one extra text line, `Notice: <message>`, after the usual content ([Login](./login.md#how-it-works)). The code is in `src/server/tools/login.ts` and `src/server/cli.ts`.

## Filters from the config file

Set defaults once in `botticelli.config.json` and `search`, `related`, `collection` and `visual_search` use them every time. This project config asks for wide portrait images and 6 Refs per page:

```json
{
  "filters": { "minWidth": 1000, "orientation": "portrait", "media": "image" },
  "search": { "limit": 6 }
}
```

Then `search` with only a query (`{"query": "editorial photography warm light"}`) returns this, trimmed:

```json
{
  "refs": [
    {
      "handle": "#1",
      "stable": "p:42c0",
      "source": "pinterest",
      "title": "The Scent of Light 03",
      "width": 1792,
      "height": 2688,
      "sourceDomain": "instagram.com",
      "author": "fromunilog",
      "palette": ["#322a20", "#52321f", "#d7ba86", "#c07937", "#854924"]
    },
    "…"
  ],
  "dropped": [
    { "reason": "min-width: under 1000", "count": 18 },
    { "reason": "blocked domain: payhip.com", "count": 1 },
    { "reason": "low-res", "count": 4 }
  ],
  "next": "…"
}
```

The Source read 29 Refs to find six that pass (captured on 2026-12-23). Pass `next` as `cursor` to go on from there. See [Recipes](./recipes.md#filter-presets-in-the-config-file).

## Troubleshooting / FAQ

More answers: [FAQ](./faq.md) and [Troubleshooting](./troubleshooting.md).

**Why can I not call `related` on a search result?** Only when logged out. Logged-out Pinterest search returns Refs with no pin id, so there is nothing to look up (measured 2026-12-02). Paste a pin link, or set up a [login](./login.md): with it, search results have real ids and `related` chains (probed 2026-12-05).

**What happens when a Source cannot do something?** The tool returns a clear error that names the Source and the Capability. A `CapabilityError` carries the reason.

**Are Handles saved between sessions?** No. A Handle lives in one MCP session. The files in the Library are what persist.

**What does `crop` do in `visual_search`?** It limits the search to a region of the pin's image, so you can ask for "more like this part". `{ "x": 0, "y": 0, "w": 1, "h": 0.5 }` is the top half. Leave it out to use the whole image. The numbers are fractions of the image from its top-left corner.

**Why does `search` return fewer Refs than my `limit`?** The Source reads up to 12 pages to fill `limit`, but very strict filters can still leave fewer, and Pinterest ends some feeds early. Pass `next` as `cursor` to get more.
