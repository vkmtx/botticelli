<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Configuration

> **Status:** the environment variables and the project config file `botticelli.config.json` are built (M1, M3a, M3b, M4, M5). The Are.na token is planned.

## In one minute

botticelli reads a few environment variables (a proxy, a timeout, a folder for learned endpoints, a folder for the cache and one for the Library, a switch for the Hunter) and one optional file, `botticelli.config.json`, for the default filters, the search size and the Library folder. Everything has a default, so you set none of them unless you need to.

## Environment variables (built)

| Variable | Default | What it does | Defined in |
|---|---|---|---|
| `BOTTICELLI_PROXY` | none | HTTP(S) proxy URL for every Pinterest request. Wins over the standard variables. The Hunter's headless browser uses it too | `src/sources/pinterest/transport.ts` (`proxyFromEnv`) |
| `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy` | none | Used when `BOTTICELLI_PROXY` is empty, in this order | `src/sources/pinterest/transport.ts` (`proxyFromEnv`) |
| `BOTTICELLI_TIMEOUT_MS` | `20000` | Longest wait for response headers, and longest silence between body chunks. A number from 1 to 2147483647; any other value falls back to the default | `src/sources/pinterest/transport.ts` (`timeoutMs`) |
| `BOTTICELLI_ENDPOINTS_FILE` | `~/.config/botticelli/endpoints.json` | Where learned Candidates are saved and read | `src/sources/pinterest/registry.ts` (`defaultRegistryFile`) |
| `BOTTICELLI_CACHE_DIR` | `~/.cache/botticelli` | Root of the disk cache | `src/cache/disk.ts:45` |
| `BOTTICELLI_LIBRARY` | none | Folder of the Library. Wins over `library` in `botticelli.config.json`. A relative path is resolved against the working directory. It is the only setting that may point outside the project: whoever launches the server sets it, so a folder elsewhere or a symlink there is allowed. Use it when the server can start in different folders (a worktree, a subfolder) and the refs should land in one place | `src/server/config.ts` |
| `BOTTICELLI_FFMPEG` | `ffmpeg` on `PATH` | Path to the ffmpeg binary that `frames` runs. Only `frames` needs ffmpeg; every other tool works without it. On Windows it is an absolute path to `ffmpeg.exe`, with its drive or network share, or a plain name to look up on `PATH`; a relative path, or one with no drive (`\tools\ffmpeg.exe`), is refused. The lookup there takes `.exe` files only, from the full folder paths in `PATH`, and never from the folder the server runs in. Read at each call | `src/video/ffmpeg.ts`, `src/video/lookup.ts` |
| `BOTTICELLI_PINTEREST_COOKIE_FILE` | none (the default cookie file) | Path to a cookie file (a Netscape `cookies.txt` or one `Cookie` header line), `chmod 600`. Overrides the default cookie file (`~/.config/botticelli/pinterest.cookie`, or `%APPDATA%\botticelli\pinterest.cookie` on Windows), whose presence turns on the optional Pinterest [login](./login.md) by itself. Read on the first Pinterest call, and again when the file changes. A refused file fails every Pinterest call, unless an earlier login still works. `logout` never deletes this file | `src/sources/pinterest/pinterest.ts` (`createPinterestSource`) |
| `BOTTICELLI_HUNTER` | on | `off` turns the [Hunter](./resilience.md#hunter-and-health) off: no browser opens, neither when every Candidate fails nor during `health`, and the original error is returned. Any other value leaves it on. Read at each hunt | `src/sources/pinterest/pinterest.ts` (`huntOnce`) |
| `BOTTICELLI_CHROME` | none | Path to a Chrome or Chromium executable for the Hunter and the login window. Tried first, before the rest of the [browser launch order](./resilience.md#browser-launch-order). Read at each launch | `src/sources/pinterest/hunter.ts` (`browserLaunchOrder`) |

An empty value counts as unset for all of them. In the defaults above, `~` is the home directory of the user running the process. A `~` you write in a value is not expanded: in an MCP client's `env`, where no shell runs, write the absolute path.

Example:

```sh
BOTTICELLI_PROXY=http://127.0.0.1:8080 \
BOTTICELLI_TIMEOUT_MS=40000 \
BOTTICELLI_CACHE_DIR=/tmp/botticelli-cache \
npm run test:live
```

## Project config file: `botticelli.config.json`

The server looks for `botticelli.config.json` in the folder it starts in (its working directory). With `claude mcp add -s project`, that is the project folder. A missing file means all defaults. The file is read once, when the server starts, so restart the server after you change it.

```json
{
  "library": "./refs",
  "filters": {
    "minWidth": 600,
    "orientation": "portrait",
    "excludeLowRes": true,
    "media": "image",
    "blockDomains": ["etsy.com", "shutterstock.com"]
  },
  "search": { "limit": 24 }
}
```

| Key | Type | Default | What it does |
|---|---|---|---|
| `library` | string, not empty | `<cwd>/refs` | Folder of the Library. A relative path is resolved against the working directory. It must stay inside the working directory, symlinks included; for a folder elsewhere use `BOTTICELLI_LIBRARY` |
| `filters.minWidth` | whole number above 0 | none | Drop refs narrower than this |
| `filters.orientation` | `any`, `portrait`, `landscape`, `square` | `any` | Keep one orientation |
| `filters.excludeLowRes` | boolean | `true` | Drop refs the Source marks low-res |
| `filters.media` | `any`, `image`, `video` | `any` | Keep one kind of media. It is also sent to the Source with the search |
| `filters.blockDomains` | string[] | the built-in list of shops and stock sites | Replaces that list |
| `search.limit` | whole number, 1 to 100 | `24` | How many refs `search`, `related` and `collection` return when the call has no `limit`. The Pinterest adapter's own defaults (20, and 25 for a board) apply only when you call it from code ([Sources](./sources.md#where-the-defaults-come-from)) |

These are defaults. Filters passed in a `search` call override the file. See [Tools](./tools.md#search).

The file is strict. An unknown key, at any level, is an error. This is on purpose: a cookie or a token has no place in it ([Login](./login.md) uses a separate cookie file). A bad file stops the server at start. The message names the file and the key path (`(root)` for a key at the top), and never repeats your value:

```text
[botticelli] botticelli.config.json: filters.minWidth: Too small: expected number to be >0
[botticelli] botticelli.config.json: (root): Unrecognized key: "cookie"
```

This file sits in the project folder, so a cloned repo can ship it. That is why `library` must stay inside the working directory: an absolute path elsewhere, a `../` path, or a folder that is a symlink out of it (or sits under one) makes the MCP server's `save`, `remove`, `moodboard` and `library` refuse to run. Everything the tools write stays inside the Library folder either way. To keep the Library outside the project (for example `../shared-refs`), set `BOTTICELLI_LIBRARY` in the server's environment: it wins over `library` and may point anywhere, a symlink included, because only whoever launches the server sets it. If you set neither, `save`, `remove`, `moodboard` and `library` also refuse when the default `refs/` folder is itself a symlink.

## Options in code (built)

These are not environment variables. They are arguments to the functions, for scripts and tests.

| Option | Where | Default |
|---|---|---|
| `registryFile` | `createPinterestSource({ registryFile })` | `BOTTICELLI_ENDPOINTS_FILE`, then the path above |
| `locale` | `createPinterestSource({ locale })` | `en-US`. Sent as `Accept-Language` |
| `transport` | `createPinterestSource({ transport })` | undici `fetch`, through the proxy if set |
| `endpoints` | `createPinterestSource({ endpoints })` | `endpoints.default.json`. The bundled Candidates; tests point a Capability at a dead resource. The Hunter still opens the page of the real bundled default |
| `launchBrowser` | `createPinterestSource({ launchBrowser })` | a headless browser in the [browser launch order](./resilience.md#browser-launch-order), but only when no `transport` is given. With an injected `transport` and no `launchBrowser` there is no Hunter, so a test never opens a real browser on the live site |
| `dir`, `maxBytes`, `now` | `createDiskCache({ … })` | env or `~/.cache/botticelli`, 200 MB, `Date.now` |
| `maxBytes` | `saveRef({ … })` | 30 MB |
| `configured` | `libraryRoot({ cwd, configured })` | `<cwd>/refs`. The server passes `BOTTICELLI_LIBRARY` when set, else `library` from the config file |

## Planned

> **Status:** planned. Names may change.

| Setting | Source | Notes |
|---|---|---|
| Are.na token variable | environment | `BOTTICELLI_ARENA_TOKEN` is proposed in issue #7. M6 |

## Troubleshooting / FAQ

**I set `BOTTICELLI_TIMEOUT_MS=0` and nothing changed.** Zero, negative numbers and non-numbers fall back to 20000.

**Which proxy wins?** `BOTTICELLI_PROXY`, then `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy`.

**Where is my configuration file?** `botticelli.config.json`, in the folder the server starts in. It is optional. The server does not search parent folders.

**I changed the file and nothing happened.** The server reads it at start. Restart the server.

**The server exits with `[botticelli] botticelli.config.json: …`.** The file has bad JSON, an unknown key or a value out of range. The message names the key. Fix it and start again.

**Can I change the Library folder?** Yes. Set `library` in `botticelli.config.json` for a folder inside the project, or `BOTTICELLI_LIBRARY` in the server's environment for any folder (it wins over the file). The default is `refs/` in the working directory.

**`save` says my Library is `outside the project folder`.** The `library` in `botticelli.config.json` leaves the working directory, directly or through a symlink. Move it inside the project, or set `BOTTICELLI_LIBRARY` to that folder instead.

**Does the cache folder grow without limit?** No. It holds at most 200 MB and prunes the oldest entries.
