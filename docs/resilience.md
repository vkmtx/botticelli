<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Resilience

![TAB. III — Resilientia](assets/plates/tab-iii-resilientia.jpg)

> **Status:** endpoint registry, failover, shape-based extraction and timeouts are built (M1). The Hunter and `health` are built (M4, #5).

## In one minute

Pinterest has no public search API, and the web resources it does serve change without notice. botticelli plans for that. Each capability has an ordered list of ways to call it (Candidates). When the first fails, the next is tried, and the one that worked is remembered on disk. Pins are found by their shape, not by a fixed path, so small changes to the JSON do not break parsing. When every Candidate fails, the Hunter looks at how the real site does it now and learns the new way.

## Endpoint registry

An Endpoint registry maps each Capability to an ordered list of Candidates.

`src/sources/pinterest/endpoints.default.json` holds the defaults:

| Capability | Candidates, in order |
|---|---|
| `search` | `BaseSearchResource` |
| `related` | `RelatedPinFeedResource`, then `RelatedModulesResource` |
| `pin` | `PinResource` |
| `board_info` | `BoardResource` |
| `board` | `BoardFeedResource` |

`RelatedPinFeedResource` works logged out. `RelatedModulesResource` needs a login (measured 2026-12-02), so it is a fallback for a logged-in session.

### Candidates and placeholders

A Candidate is one way to call a Capability:

```json
{
  "resource": "RelatedPinFeedResource",
  "handler": "www/pin/[id].js",
  "sourceUrl": "/pin/{pin}/",
  "options": { "pin": "{pin}", "field_set_key": "unauth_react", "source": "unknown", "top_level_source": "unknown", "top_level_source_depth": 1 }
}
```

| Field | Role |
|---|---|
| `resource` | The resource name in the URL: `/resource/<resource>/get/` |
| `handler` | Sent as the `X-Pinterest-PWS-Handler` header |
| `sourceUrl` | The `source_url` query value. May hold placeholders |
| `options` | The `options` object in the `data` query value. May hold placeholders |

Placeholders are `{name}` inside any string, including nested values. They are filled from the call's variables. A placeholder with no variable stays as written.

| Placeholder | Filled with | Used by |
|---|---|---|
| `{query}` | The search text | `search` |
| `{query_uri}` | The search text, URL-encoded | `search` |
| `{pin}` | The numeric pin id | `related`, `pin` |
| `{username}`, `{slug}` | Parts of the board URL | `board_info` |
| `{board_path}` | `/<user>/<board>/` | `board_info`, `board` |
| `{board_id}` | The id returned by `board_info` | `board` |

### Promotion and persistence

- `candidates(capability)` returns learned Candidates first, then the defaults, with no duplicates (a Candidate is the same when resource, handler, sourceUrl and options are all equal).
- When a Candidate really answers (refs, the pin asked for, or a board) after an earlier one failed in the same call, it is promoted: it moves to the front and the registry is written to disk.
- File: `BOTTICELLI_ENDPOINTS_FILE`, else `~/.config/botticelli/endpoints.json`. The folder is created if missing. The file is written owner-only (`0600`, also over an older file) on macOS and Linux.
- The file is a JSON object from Capability name to an array of Candidates. Entries with a bad shape are ignored. An unreadable file counts as empty.
- The file is read once when the Pinterest source is created. A running process does not re-read it to choose a Candidate. Before it saves a promotion, it reads the file again and changes only that Capability, so several servers on one file keep what each other learned. The new file replaces the old one in one step, so no process reads half of it.
- The file can be a symlink, for example into your dotfiles. The link stays, and the file it points at is written, or created when it is not there yet.
- `promote` never throws. If it cannot write, it prints `[botticelli] could not save endpoint registry to <file>: <reason>` to stderr and carries on.

To fix a broken endpoint yourself, add a Candidate. See [CONTRIBUTING.md](../CONTRIBUTING.md#fixing-a-broken-endpoint).

## Failover rules

These rules are in `call()` in `src/sources/pinterest/pinterest.ts` and are tested in `test/pinterest/failover.test.ts`.

1. **Network errors never fail over.** A `NetworkError` (DNS, TCP, TLS, timeout, a stalled or cut body) ends the call at once, with the pages already read when there are any ([Paging safeguards](#paging-safeguards)). Another endpoint cannot fix your connection.
2. **Only a `SourceError` fails over.** That is an HTTP error status, a resource-level error in the JSON, or a body that is not JSON.
3. **Only the first page fails over.** A bookmark belongs to the resource that issued it, so later pages of a call stay on the Candidate that served the first one.
4. **A cursor pins the call to the Candidate that issued it.** The cursor names its resource, so page 2 goes there even when another call promoted a different Candidate in between. The same holds for a cursor with no bookmark: it counts refs of that Candidate's page. When the resource is no longer registered, the cursor is refused with `This cursor comes from an endpoint that Pinterest <capability> does not use now. Run the call again without the cursor.` A cursor from an older version names no resource and goes to the first Candidate, as before.
5. **Promotion needs a failure first, and a usable answer.** Success on the first Candidate changes nothing. A fallback that answers with no refs gives you that empty page, but it is not promoted or saved, so a first Candidate that was only busy for a moment is back on the next call.
6. **The error says what was tried.** It reads `Pinterest <capability> failed on every known endpoint: <each message>`, or `…on the endpoint that issued the cursor: …` for rules 3 and 4. It carries the last HTTP status.

A resource call follows at most 3 redirects, only over `https` and only to `pinterest.com`, `www.pinterest.com` or a regional `xx.pinterest.com` host. Any other redirect counts as a failure of that Candidate, and nothing is sent there.

Before failover, the transport retries `429` and `5xx` answers twice, waiting 1 s then 2 s. Image and video downloads retry once. When a `429` says how long to wait (`Retry-After`), a wait of up to 10 s is honoured. A longer one ends the attempt at once, and the error says how long Pinterest asks to wait.

## Shape-based extraction

`extractRefs` walks the whole JSON body and treats any object as a pin when it has an `id`, a `type` that is absent or `"pin"`, and at least one image under `images` whose URL is on `https://*.pinimg.com/`. It does not care which wrapper key held it (`results`, `data`, modules). The walk stops at depth 40.

- Promoted pins (ads) are dropped.
- Typed objects that are not pins (stories, boards, users) are skipped, and their inner pins are not results.
- The best image is the first of `orig`, `736x`, `564x`, `474x`, `236x`. With none of those, it takes the widest rendition that has a usable URL.
- The extractor also returns `raw`, the count of items on the page, even those skipped. Paging stops on `raw`, not on how many Refs survived, so a page made only of ads does not look like the end of the feed.
- Videos: it prefers a 720p MP4 and derives a single-file rendition from an HLS URL when it can.
- Long hashtag walls in descriptions are cut to the prose plus the first five tags.

## Paging safeguards

Pinterest sometimes ignores the bookmark and replays page one marked `-end-`. The pager handles it:

- A page that adds nothing new is retried, up to 3 times, waiting 300 ms, 600 ms, 900 ms. Without a bookmark the session cookie is cleared first, because a degraded session keeps serving the same short feed.
- On a first call, an early `-end-` is retried when the board's pin count says more should exist.
- A page is new when it brings a pin the call has not read yet, also one that the media filter drops.
- After two pages in a row with nothing new, each already re-read, the call ends with what it has. `next` goes on from there.
- One call reads at most 12 pages.
- When a re-read fails, the page already read stands if it brought a new pin. A page that brought none counts as a page that failed. When a later page fails (a rate limit, a server error, a dropped connection), the call returns the Refs it has, and `next` resumes at the page that failed. A call fails only when it has nothing to return.

## Timeouts

| What | Value |
|---|---|
| Wait for response headers | 20 000 ms, or `BOTTICELLI_TIMEOUT_MS` |
| Silence between body chunks | The same value. A long download is fine while bytes keep arriving |
| Failure | A `NetworkError` that names the host. It mentions `BOTTICELLI_PROXY` when no proxy is set |

Set `BOTTICELLI_TIMEOUT_MS` to a number from 1 to 2147483647 (the longest a timer holds, about 24 days). Any other value falls back to the default.

### Cancelling a call

`search`, `related`, `collection`, `get`, `visualSearch`, `health`, `fetchImage` and `fetchVideo` take a `signal`. When it aborts, the request or the wait in progress ends at once, nothing else starts, and the call rejects with the signal's reason. A cancel says nothing about the endpoint: it is not retried, does not fail over, promotes nothing, starts no hunt and gives no partial page. A hunt that is already running goes on, because other calls may be waiting for it; the call that was cancelled just stops waiting.

## Hunter and health

> **Status:** built (M4, #5). The Hunter runs by itself; `health` is a tool.

**The Hunter** runs when every Candidate of a Capability fails on a first call, and the failures say the endpoint itself changed ([Limits](#hunter-limits)).

1. It opens a headless Chrome or Chromium with `playwright-core`, in the [browser launch order](#browser-launch-order) below, always with the Chromium sandbox on. It never downloads a browser ([ADR 0003](./adr/0003-no-native-deps.md)). `playwright-core` is an optional dependency and is loaded only when a hunt really runs.
2. It loads the equivalent page of the real site, built from the bundled default Candidate (never a learned one), on `https://www.pinterest.com` only. It scrolls up to three times.
3. It captures the `/resource/<Name>Resource/get/` responses with a 2xx status whose body contains `pinimg`, on any `https` Pinterest host (logged in, www redirects to a regional host such as `br.pinterest.com`). It stops scrolling once it has an accepted Candidate that looks like the capability's main feed (`…SearchResource` for search, not `SearchTabResource`).
4. From each request it takes `resource`, the `X-Pinterest-PWS-Handler` header, `source_url` and `options`: from the query of a GET, or from the form body of a POST (`application/x-www-form-urlencoded`, at most 64 KB; any other body is refused). The replay is always a GET on `https://www.pinterest.com`, whatever host or method the site used. It drops the per-request keys (`bookmarks`, `request_identifier`, `client_tracking_params`) and replaces the call's own values (`query`, `pin`, `board_id`, `board_path`, `username`, a crop) with placeholders. Only whole values are replaced: a whole path segment, a whole URL parameter value (the query only in `q` or `query`), a whole option value under the key that carries it (`query`, `pin_id`, `board_id`…). So a search for `pins` leaves `scope: "pins"` and `/search/pins/` alone, and `arch` does not touch `/search/`. An option that is itself a URL (a nested `source_url`) is templated the same way.
5. It ranks what it found, likely names first (`Search` for search, `Related` for related…), at most five, and replays each without the browser. A replay must really answer: refs for a search or a feed, the same pin id for `get`, a board with an id for a board.
6. The first one that answers is promoted: it goes to the front of the registry and is written to the learned file. The stderr log says `[botticelli] Hunter: search now uses <Resource>`.
7. Timeout: 30 seconds, from launch to the last replay. The browser is always closed.

When the hunt fails, the tool error keeps the original failures and adds `; Hunter: <reason>`.

What the Hunter refuses to persist, because a sniffed request is third-party input:

| Refused | Why |
|---|---|
| A request that is not https on a Pinterest host (www or a regional host such as `br.pinterest.com`), or not on `/resource/<Name>Resource/get/` | Only the site's own resources become Candidates |
| A resource name that is not letters ending in `Resource` | No path tricks in the URL it builds |
| A handler that is not 1 to 200 printable characters | It goes into a header |
| A `source_url` that is not a same-site path (`//…`, `https://…`, a backslash, over 2000 characters) | The replay stays on Pinterest |
| `options` that are not an object, or over 16 KB | Keeps the learned file small and sane |
| No placeholder for the caller's identity (`{query}` for search, `{pin}` for related, `get` and visual search, `{board_id}` or `{board_path}` for a board) | A captured "poster" search would answer "poster" forever |
| The caller's query (3 characters or more; raw, percent- or `+`-encoded), pin id or board still somewhere outside a placeholder, nested URLs and free text included. A query that is a word of Pinterest's own fixed requests (`pins`, `typed`, `search`…) cannot be told apart and is not checked | The learned file would keep a private search, and replay it, forever |

#### Hunter limits

- Once per Capability per process. Every caller shares that one hunt: a call that fails while it runs waits for it, then replays the result with its own query. A failed hunt is not retried until the server restarts.
- No hunt on a network error, a refused input, an unsupported Capability, or a call with a `cursor` (that call must stay on the endpoint that issued the cursor).
- No hunt when the endpoint is fine and the answer is about something else: a rate limit (`429`), a server error (`5xx`) as the last answer, or a `404` with Pinterest's own `Pin not found` or `Board not found`. A login refusal (`401` or `412`) does not count as the last answer: logged out, the fallback of `related` always gives one, and it does not hide a `5xx` from the endpoint before it. Such a call does not use up the hunt of its Capability. A resource name Pinterest no longer knows also answers `404`, but with no `resource_response` (measured 2026-12-28), so it still starts a hunt.
- `BOTTICELLI_HUNTER=off` turns it off, for the automatic path and for `health` ([Configuration](./configuration.md#environment-variables-built)).
- With a login, the browser gets the login cookies, scoped to `.pinterest.com` only. No cookie value appears in a reason, a log or a tool result ([ADR 0004](./adr/0004-optional-login.md)).
- The browser goes through the same proxy as every other request (`BOTTICELLI_PROXY`, then the standard variables). A `user:pass` in the proxy URL is handed to the browser apart from the server and never appears in a reason or a log.
- The browser always runs with the Chromium sandbox (`chromiumSandbox: true`), because it loads live third-party pages, with the login cookies when there is a login.
- A replay made to validate a sniffed Candidate never drops the login: a 401 or 403 there counts as that Candidate's failure (the resource may refuse the session while the login is fine). A 401 or 403 on a normal call still drops it.
- The learned file is written `0600` (see [Promotion and persistence](#promotion-and-persistence)).
- No browser found: the reason says `no browser for the Hunter (<detail>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable`.

**Health** checks every Capability of every Source with one small real request each. For Pinterest, in order: `search` (`poster`, 5 results), `get` and `related` on the first pin found, `collection` on a known public board, and `visual_search`, which is skipped when logged out. When every endpoint of a check fails, the Hunter runs inside that call, as it would for any call. A check that answers with no refs (search, related, visual search) starts the Hunter itself and runs once more when the hunt worked. `collection` with no refs is reported, not hunted. The [`health` tool](./tools.md#health) returns the report: what was checked, which endpoint answered, what was hunted and what was recovered. Health runs locally, only when you call it. A daily check in GitHub Actions is an automation and is out of scope unless the owner asks.

The acceptance test for M4 (`test/live/hunter.test.ts`): point the registry at a dead search resource, run `health`, and see `search` answer again with no manual step. The new resource is in the learned file, and a fresh source with the Hunter off searches with it.

### Browser launch order

The Hunter tries these in order and takes the first that starts. It never downloads one. `BOTTICELLI_CHROME` is read at each launch (`browserLaunchOrder` in `src/sources/pinterest/hunter.ts`).

1. `BOTTICELLI_CHROME`, when set: a path to a Chrome or Chromium executable.
2. An installed Google Chrome (`channel: 'chrome'`).
3. Playwright's default Chromium (the build `playwright-core` pins).
4. The newest Chromium build already in Playwright's cache (`PLAYWRIGHT_BROWSERS_PATH`, else the platform's `ms-playwright` folder), whatever build `playwright-core` pins.

Every Hunter launch is headless; the [login window](./login.md) uses the same order but opens a visible window. The Chromium sandbox is on either way, and the launch goes through the proxy when one is set. When none starts, the reason is `no browser for the Hunter (<detail>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable`.

## Troubleshooting / FAQ

**`PinResource: Pin not found` or `BoardResource: Board not found`.** The pin or the board does not exist, was deleted, or the link has a typo. Pinterest says `Board not found` for an unknown user too. The endpoint works, so the Hunter does not run.

**Search suddenly fails with HTTP 4xx on every endpoint.** Pinterest probably changed the resource. Open a "source broken" issue with the error text and date. Do not paste cookies.

**I fixed an endpoint locally and it vanished.** The learned file is `~/.config/botticelli/endpoints.json` (or your env path). A fix meant for everyone goes into `endpoints.default.json` through a PR.

**The registry keeps a bad Candidate first.** Delete the learned file or remove the entry. A promoted Candidate stays first until a different one is promoted.

**Why did `related` use the second Candidate?** The first failed, and the second answered. That is failover.

**`Network error reaching www.pinterest.com: <reason> (if pinterest.com is blocked on your network, set BOTTICELLI_PROXY)`.** The host is blocked or down. Failover does not apply. Use a proxy.
