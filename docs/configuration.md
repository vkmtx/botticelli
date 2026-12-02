<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Configuration

> **Status:** the environment variables below are built (M1, M3a). The project config file `botticelli.config.json`, the cookie variable and the Are.na token are planned.

## In one minute

botticelli reads four environment variables today: a proxy, a timeout, a folder for learned endpoints and a folder for the cache. Everything has a default, so you set none of them unless you need to. A `botticelli.config.json` for filters and the Library folder is planned.

## Environment variables (built)

| Variable | Default | What it does | Defined in |
|---|---|---|---|
| `BOTTICELLI_PROXY` | none | HTTP(S) proxy URL for every Pinterest request. Wins over the standard variables | `src/sources/pinterest/transport.ts:14` |
| `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy` | none | Used when `BOTTICELLI_PROXY` is empty, in this order | `src/sources/pinterest/transport.ts:14` |
| `BOTTICELLI_TIMEOUT_MS` | `20000` | Longest wait for response headers, and longest silence between body chunks. Zero or a non-number falls back to the default. A negative value is not rejected today, so set a positive one | `src/sources/pinterest/transport.ts:18` (default at line 10) |
| `BOTTICELLI_ENDPOINTS_FILE` | `~/.config/botticelli/endpoints.json` | Where learned Candidates are saved and read | `src/sources/pinterest/registry.ts:30` |
| `BOTTICELLI_CACHE_DIR` | `~/.cache/botticelli` | Root of the disk cache | `src/cache/disk.ts:44` |

An empty value counts as unset for all of them. `~` is the home directory of the user running the process.

Example:

```sh
BOTTICELLI_PROXY=http://127.0.0.1:8080 \
BOTTICELLI_TIMEOUT_MS=40000 \
BOTTICELLI_CACHE_DIR=/tmp/botticelli-cache \
npm run test:live
```

## Options in code (built)

These are not environment variables. They are arguments to the functions, for scripts and tests.

| Option | Where | Default |
|---|---|---|
| `registryFile` | `createPinterestSource({ registryFile })` | `BOTTICELLI_ENDPOINTS_FILE`, then the path above |
| `locale` | `createPinterestSource({ locale })` | `en-US`. Sent as `Accept-Language` |
| `transport` | `createPinterestSource({ transport })` | undici `fetch`, through the proxy if set |
| `dir`, `maxBytes`, `now` | `createDiskCache({ … })` | env or `~/.cache/botticelli`, 200 MB, `Date.now` |
| `maxBytes` | `saveRef({ … })` | 30 MB |
| `configured` | `libraryRoot({ cwd, configured })` | `<cwd>/refs` |

## Planned

> **Status:** planned. Names may change.

| Setting | Source | Notes |
|---|---|---|
| `BOTTICELLI_PINTEREST_COOKIE_FILE` | environment | Path to a cookie file, `chmod 600`. See [Login](./login.md). M5 |
| Are.na token variable | environment | Name not decided. M6 |
| `botticelli.config.json` | project root | Overrides the default filters (blocked domains, minimum width, low-res handling) and the Library folder. Not built. The filter options it will set are the ones of `applyFilters` today |

## Troubleshooting / FAQ

**I set `BOTTICELLI_TIMEOUT_MS=0` and nothing changed.** Zero and non-numbers fall back to 20000.

**Which proxy wins?** `BOTTICELLI_PROXY`, then `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy`.

**Where is my configuration file?** There is none yet. Use environment variables.

**Can I change the Library folder?** Not from the outside yet. The default is `refs/` in the working directory.

**Does the cache folder grow without limit?** No. It holds at most 200 MB and prunes the oldest entries.
