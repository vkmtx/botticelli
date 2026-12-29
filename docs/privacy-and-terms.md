<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Privacy and terms

> **Status:** describes the built code (M0 to M5, including the MCP server, the login and the Hunter, and the Are.na channels and blocks of M6) and the decisions in [ADR 0002](./adr/0002-scraping-and-terms.md).

## In one minute

botticelli is not affiliated with Pinterest. It reads the same public web resources the Pinterest website reads, because the official API has no keyword search for third-party apps. That is against the spirit of Pinterest's Terms of Service, and you should know it before you use the tool. Are.na is read through its public API. The server sends requests only to Pinterest, Are.na and their image hosts. It has no telemetry. Saved images are for reference, and every saved image keeps its origin so you can credit the creator.

## Terms of Service

- The official Pinterest API v5 has no public keyword search for third-party apps. It reaches only the signed-in user's own pins and boards, and Standard access needs an app review.
- To search references, botticelli reads the JSON resources that pinterest.com uses (`/resource/<Name>Resource/get/`). Those are not a public API. They can change or be blocked without notice.
- Using them is against the spirit of Pinterest's Terms of Service. This project accepts that tradeoff and says so openly. You use it at your own risk. Read Pinterest's current terms and decide.
- botticelli keeps the request rate modest and drops ads. It sends a desktop-browser `User-Agent` and the headers the website's own scripts send (`X-Requested-With`, `X-Pinterest-AppState`). It does not use a browser or try to look like a person.
- If you log in, your Pinterest account can be restricted. Use a secondary account ([Login](./login.md)).
- Are.na has a public API, and botticelli uses only that. Its terms forbid scraping and bulk collection, so the adapter reads at most 3 pages of 50 blocks per request to the Source, and only when you ask ([Sources](./sources.md#limits)).

Not affiliated: botticelli is an independent open-source project. It has no Pinterest or Are.na branding. "Pinterest" is a trademark of its owner.

## Reference use and credit

- Downloaded images are for reference: studying, mood boards, briefs. They are not yours to republish.
- Respect the creators. When you use a reference in work you publish, credit the source and ask permission where needed.
- Every saved image gets a [Sidecar](./library-and-moodboards.md#sidecar-fields) with `pageUrl`, `sourceLink`, `sourceDomain`, `author` and `collection`. Credits in a moodboard come from there.

## Request rate

- There is no background crawler. Requests happen when you or your agent call a tool or a function.
- One request to a Source reads at most 12 result pages on Pinterest and 3 on Are.na. A tool call makes one per query, and up to 2 more per query to replace Reposts and broken thumbnails; it stops as soon as one comes back short. The MCP tools ask for 24 refs unless the call or `search.limit` says otherwise ([Configuration](./configuration.md#project-config-file-botticelliconfigjson)). The Pinterest adapter, called from code, asks for 20 (25 for a board).
- 429 and 5xx answers are retried: on Pinterest twice, with a 1 s and a 2 s wait, and on Are.na once, after 1 s. A 429 that asks for a longer wait gets it, up to 10 s.
- There is no global rate limiter in the code today. A measurement on 2026-12-02 ran 30 logged-out searches in a row and 10 in parallel with no block. That is not a guarantee. Keep it modest.

## What is sent where

| To | What | Why |
|---|---|---|
| `www.pinterest.com` | The search text, pin ids, board paths and a small JSON `options` object, as query parameters. Headers: a desktop-browser `User-Agent`, `Accept-Language` (`en-US` by default), `X-Pinterest-Source-Url` (the page path the call stands for, as the website's own scripts send it), and the session cookies and CSRF token that Pinterest itself issued during the run | Resource calls |
| `pin.it` and Pinterest hosts | A GET with no body, only when you pass a short link | Resolve the link to a pin |
| `*.pinimg.com` (HTTPS) | A GET with `Referer: https://www.pinterest.com/` | Download images and videos |
| `api.are.na` | A channel slug or a block id, in the address, and a page number. Headers: a `User-Agent` that names a generic client (`visual-reference-mcp`). No cookie, no token | Read a channel or a block you asked for |
| `images.are.na` and `d2w9rnfcy7mm78.cloudfront.net` (HTTPS) | A GET with the same `User-Agent` | Download Are.na images |
| `www.pinterest.com` in a headless Chrome | Only when the [Hunter](./resilience.md#hunter-and-health) runs (every endpoint failed, or `health` found a broken one; at most once per Capability per process). It opens one page built from your query, pin or board, like a visitor would, and the page loads what it normally loads. With a login, the login cookies go along, scoped to `.pinterest.com`. `BOTTICELLI_HUNTER=off` stops it | Find the resource the site uses now |
| Your proxy, if you set one | All of the above, the Hunter's browser included | Your network policy |

Nothing else. The MCP server only fetches from Pinterest, Are.na and their image hosts. The Hunter's page may load more than that, as the real site does in any browser. A search from your query goes to Pinterest. It does not go to any other service.

One request is not made by botticelli. A [Moodboard](./library-and-moodboards.md#moodboards) page asks Google Fonts for two fonts (Cinzel and EB Garamond). Your browser makes that request, when you open the page. The server does not, and the page falls back to Georgia if the request is blocked.

## What is stored, and where

| What | Where | Notes |
|---|---|---|
| Saved refs, sidecars and moodboard pages | The Library, `refs/` by default | Your files |
| Project settings | `botticelli.config.json` in the folder the server starts in | Optional. No secrets |
| Learned endpoints | `~/.config/botticelli/endpoints.json` | Resource names and options. No personal data |
| Cache | `~/.cache/botticelli` | Folders `0700`, files `0600`. Safe to delete |
| Pinterest session cookies | Memory only | A jar for the run. Never written to disk |
| Logs | stderr | Short messages. Cookie values never appear, also for the login cookie (tests check this) |

## Telemetry

None. The source code contains no analytics, no crash reporting and no call to any host other than the ones in the table above. You can check: search `src/` for URLs and for `fetch`. The MCP server talks to its client over stdio and opens no network port. The only third-party request in the whole project is the font request a Moodboard page makes in your browser (see above).

## Reporting a problem

- A vulnerability: use a private Security Advisory, see [SECURITY.md](../SECURITY.md).
- A Pinterest takedown request or a question about these terms: open an issue or contact the maintainer, @vkmtx.

## Troubleshooting / FAQ

**Can I use the images in my product?** Not as they are. They are references. Ask the creator.

**Will Pinterest ban me?** Anonymous use has not triggered a block in testing. A logged-in session can restrict the account. That is why login is opt-in.

**Does botticelli send my queries to anyone besides Pinterest?** No.

**Does it store my Pinterest password?** No. It never asks for one.
