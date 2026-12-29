<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Troubleshooting

> **Status:** built (M3b, #4). Covers what is built up to M3b. An index of every message a user can see from the server, the Pinterest source and the Library, taken from `src/server/`, `src/sources/pinterest/` and `src/library/` on 2026-12-02. Parts in `<angle brackets>` change from call to call.

## In one minute

A failed tool call comes back with `isError` set and one message, with no stack trace and no headers. Find the message in the tables below. A message that starts with `[botticelli]` is written to stderr by the server itself, at start or in the background. Setup problems come first.

## Setup problems

### The agent does not list botticelli

1. Run `command -v botticelli` (`where botticelli` on Windows). If nothing prints, the install failed or your global npm folder is not on PATH (`npm prefix -g`). See [Install](./install.md#from-the-release).
2. Check the entry in your client's settings. The command is `botticelli`, with no arguments. Each client has its own file and key name ([Install](./install.md)).
3. Restart the client fully. Claude Desktop, Cursor and Windsurf read the file only at start.
4. Desktop apps may not share your terminal's PATH. Put the full path of `botticelli` in `command`.
5. From a clone, check that `npm run build` made `dist/server/index.js`.
6. Run `botticelli` in a terminal. A start error prints as `[botticelli] <message>` (see the first table).

### npm EALLOWREMOTE

npm 12 refuses to install a tarball straight from a URL. Download the file first, then install the local file:

```sh
curl -fLO https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz
npm install -g ./botticelli-0.6.0.tgz
```

The flag `--allow-remote=all` also works, but a local file is safer and works on npm 10, 11 and 12.

### Windows curl

Use PowerShell's own downloader, or save the file from the release page in your browser:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri https://github.com/vkmtx/botticelli/releases/download/v0.6.0/botticelli-0.6.0.tgz -OutFile botticelli-0.6.0.tgz
npm install -g ./botticelli-0.6.0.tgz
```

### No results or everything filtered

A search that gets no Refs back is not an error. Read `dropped` in the result: each entry has a `reason` and a `count`.

| Reason | Fix |
|---|---|
| `blocked domain: <domain>` | The site is on the shop and stock list. Set `filters.blockDomains` to your own list |
| `min-width: under <min>` | Lower `minWidth`, or drop it |
| `orientation: <actual> is not <wanted>` | Use `any`, or another orientation |
| `media: <kind>, wanted <media>` | Set `media` to `any` |
| `low-res` | Set `excludeLowRes` to `false` |
| `thumbnail: <error>` | The image could not be fetched or decoded. See the Images table |
| `repost of #<n>` | The same image already appears in the result |

The Source reads up to 12 pages to fill `limit`, but a very tight filter can still leave few Refs. Pass `next` as `cursor`, or loosen the filters. `search`, `related`, `collection` and `visual_search` all take `filters`, which win over the config for that call. Filters may also come from `botticelli.config.json` ([Configuration](./configuration.md#project-config-file-botticelliconfigjson)).

### A ref from search does not work in related

Only logged out. Logged-out Pinterest gives search, board and related results no pin id. Their Handles work in `look`, `save`, `palette` and `get` (which answers with what the search found). `related` and `visual_search` refuse them before any request: `<handle> has no page of its own to look up. Log in with the login tool (source "pinterest") and search again: refs found logged in can be looked up. The collection it is in opens with the collection tool: <url>` (the last sentence only when the Ref names its board; open that board with `collection`). When you are logged in already, for example with a Ref you saved while logged out, the message says `Search again, or pass a page link` instead. With a [login](./login.md), search results carry real pin ids and this error goes away. Without one, paste a real pin link (`https://www.pinterest.com/pin/<id>/`), a `pin.it` link or the numeric id. After `get` on a pin, its `stable` Handle works in `related` for the session ([Tools](./tools.md#what-you-can-pass-as-a-ref)).

### Network errors

`Network error reaching <host>` means the host cannot be reached. No other endpoint is tried. Check your connection, then set `BOTTICELLI_PROXY` (or `HTTPS_PROXY`) if Pinterest is blocked. For slow links raise `BOTTICELLI_TIMEOUT_MS` (default 20000). See [Configuration](./configuration.md#environment-variables-built).

### Pinterest changed something

Signs: `Pinterest search failed on every known endpoint` with the same HTTP status (403 or 404) for each endpoint. botticelli tries every known way to call Pinterest and promotes the one that works. When all fail, the [Hunter](./resilience.md#hunter-and-health) opens the real site in a headless Chrome, once per Capability per process, and learns the resource it uses now. The message then ends with `; Hunter: <reason>` when that failed too. Run the `health` tool to check every Capability at once. When the Hunter could not fix it, Pinterest probably changed more than a name. Wait and retry once, then open a "source broken" issue with the message and the date. Do not paste cookies. A learned fix lives in `~/.config/botticelli/endpoints.json`. See [Resilience](./resilience.md).

## Start-up messages (stderr)

| Message | Cause | Fix |
|---|---|---|
| `[botticelli] botticelli.config.json: cannot read (<code>)` | The file exists but cannot be read (`EACCES`, `EISDIR`) | Fix its permissions |
| `[botticelli] botticelli.config.json: invalid JSON at line <L>, column <C>` | The file is not valid JSON | Fix the syntax at that place |
| `[botticelli] botticelli.config.json: <key path>: <reason>` | A value is out of range or the key is unknown. `(root)` means a top-level key. Examples: `filters.minWidth: Too small: expected number to be >0`, `(root): Unrecognized key: "cookie"` | Fix or remove the key. Your value is never echoed |
| `[botticelli] startup failed` | A start error with no message | Run `botticelli` in a terminal and report it |

Link: [Configuration](./configuration.md#project-config-file-botticelliconfigjson).

## Tool messages

### Inputs and handles

| Message | Cause | Fix |
|---|---|---|
| `#<n> is not in the last result (it has <k> ref[s])` | `#n` is past the last numbered result, or no search ran yet | Use a number from the last result, or a stable Handle |
| `<handle> is not a handle from this session` | A `p:xxxx` Handle the session never saw (Handles do not survive a restart) | Search again, or pass a pin URL |
| `cannot give <source> ref a unique handle` | A hash collision in one session. Practically never | Start a new session |
| `Unknown source "<id>"` | `sources` names an unknown Source | Use `pinterest`, or leave `sources` out |
| `No source supports search` / `No source is configured` | The server has no Source for the call | Reinstall |
| `MCP error -32602: Input validation error: Invalid arguments for tool <tool>: <reason> at <param>` | A param is missing, out of range or of the wrong type | Fix the param ([Tools](./tools.md)) |
| `MCP error -32602: Input validation error: Invalid arguments for tool <tool>: Unrecognized key: "<name>"` | The tool has no param with that name, for example `orientation` at the top level of `search` instead of inside `filters` | Remove it, or move it to where [Tools](./tools.md) lists it |
| `` Not a cursor from this source. Pass `next` back unchanged. `` | `cursor` was edited, or is from another call | Pass the `next` of the same query unchanged |
| `A search needs a query` | The query is empty (the schema normally stops this earlier) | Give a query |

### Pins, boards and links

| Message | Cause | Fix |
|---|---|---|
| `"<input>" is not a pin. Pass a numeric pin id, a pinterest.com/pin/<id>/ link or a pin.it short link.` | The input is not a pin address | Pass a pin URL or id |
| `<handle> has no page of its own to look up. Log in with the login tool (source "pinterest") and search again: refs found logged in can be looked up. The collection it is in opens with the collection tool: <url>` | `related` or `visual_search` got a Handle with no pin id (a logged-out result) | Call `login` and search again, open the board with `collection`, or pass a pin link |
| `<url> is not a pin. …` | A board or profile URL | Use `collection` for boards |
| `"<input>" is not a board. Pass https://www.pinterest.com/<user>/<board>/ or <user>/<board>.` | The input to `collection` is not a board | Pass the board URL |
| `pinterest cannot get: this id (e1_…) comes from a logged-out search and is anonymous, so Pinterest cannot look it up again. Use a pin link or the numeric pin id` | An `e1_…` id or `/pin/e1_…/` URL (`related` says `cannot related`) | Use a real pin link |
| `The short link <url> did not lead to a pin` | A dead `pin.it` link, or one that ends on a board | Use the pin URL |
| `The short link <url> must use https` | A `pin.it` link with `http` | Use `https` |
| `The short link <url> redirects to a non-https address` | The redirect left https | Use the pin URL |
| `The short link <url> redirects away from Pinterest (to <host>)` | The link points to another site | Use the pin URL |
| `Pinterest pin failed on every known endpoint: PinResource: Pin not found.` | No such pin (deleted or wrong id) | Check the link |
| `Pinterest board_info failed on every known endpoint: BoardResource: Board not found.` | The board does not exist or is private | Check the URL. Private boards with a login were not tested |

### Pinterest answers

| Message | Cause | Fix |
|---|---|---|
| `Pinterest <capability> failed on every known endpoint: <Resource>: <reason>` | Every way to call Pinterest failed. `<reason>` is Pinterest's own message or `HTTP <status>`. With a cursor it reads `on the endpoint that issued the cursor` | Retry. If all show 403 or 404, see [Pinterest changed something](#pinterest-changed-something) |
| `Pinterest <capability>: no endpoint is registered` | The bundled endpoint table has no entry for that call (a build or packaging problem) | Reinstall botticelli. If it persists, open a source-broken issue |
| `<Resource>: answered with a non-JSON body` / `…: the answer has no resource_response` | Pinterest sent a page, not data. Often a block or a change | Retry later, then report |
| `PinResource: the answer holds no pin` / `BoardResource: the answer holds no board` | The answer had the wrong shape | Check the link, then report |
| `Network error reaching <host>: <detail>` | DNS, TCP, TLS or timeout. Details include `no response within <ms> ms`, `no data for <ms> ms while reading the body` | See [Network errors](#network-errors) |
| `…; Hunter: no browser for the Hunter (<detail>): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable` | Every endpoint failed and the Hunter could start no Chrome or Chromium ([launch order](./resilience.md#browser-launch-order)) | Install Google Chrome, run `npx playwright install chromium`, or set `BOTTICELLI_CHROME` to the executable, then restart the agent. `BOTTICELLI_HUNTER=off` stops the attempt |
| `…; Hunter: the site used no resource that answers <capability>: <names, or none seen>` | The Hunter opened the site, but nothing it saw answered the call | Open a "source broken" issue with the message and the date. Do not paste cookies |
| `…; Hunter: the Hunter timed out after 30 s` | The site was too slow, or blocked the headless browser | Retry after a restart (one hunt per process), then report |
| `…; Hunter's <Resource>: <reason>` | The Hunter learned a resource, but the call that used it failed | Retry. If it keeps failing, report |

Link: [Resilience](./resilience.md), [Sources](./sources.md#troubleshooting--faq).

### Login and cookie file

These come from the optional [login](./login.md). A cookie file that is set but refused fails every Pinterest call, not only `visual_search`. botticelli does not fall back to anonymous.

| Message | Cause | Fix |
|---|---|---|
| `pinterest cannot visualSearch: it needs a Pinterest login. Put a cookie file of a logged-in pinterest.com session at <path>, or set BOTTICELLI_PINTEREST_COOKIE_FILE to one. Or run …` | `visual_search` with no login set | Put a cookie file at the default path, or set `BOTTICELLI_PINTEREST_COOKIE_FILE` ([Login](./login.md#make-the-cookie-file-by-hand-fallback)) |
| `pinterest cannot visualSearch: the Pinterest login in BOTTICELLI_PINTEREST_COOKIE_FILE was refused (expired or logged out). Create the file again` | Pinterest answered 401 or 403 to the session | Make the file again and restart the agent. Do not click Log out in that window |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which does not exist` | The path is wrong | Use an absolute path to the file. `~` is not expanded in JSON |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which cannot be opened (<code>)` | The file exists but the open failed, for example `EACCES` | Fix its permissions |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which is not a file` | The path is a folder or another kind of entry | Point at the file |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which can be read by other users. Run: chmod 600 <path>` | Group or others can read it (macOS and Linux) | Run the `chmod` shown |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which is larger than 64 KB` | The file is too big to be a cookie file | Keep only the `pinterest.com` cookies |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which has no live _pinterest_sess cookie. Export the cookies of a logged-in pinterest.com again` | The cookies are of a logged-out page, of another site, or expired | Log in, copy the cookies again |
| `BOTTICELLI_PINTEREST_COOKIE_FILE points to <path>, which cannot be read (<code>)` | The read failed after the open | Check the file and the disk |

### Images

These appear in `look`, `palette` and `save` results, and in `dropped` as `thumbnail: <message>`.

| Message | Cause | Fix |
|---|---|---|
| `<url> is not an https pinimg.com URL. Only the Pinterest CDN is allowed.` | A URL on another host, or `http` | Use a pin URL or an `i.pinimg.com` link |
| `"<input>" is not a URL` | Not a URL | Check the input |
| `<url> answered HTTP <status>` | The CDN has no such file (a made-up path gives 403) | Check the URL |
| `<url> answered with <type>, not an image` | The CDN sent a page, not a picture | Retry, or use another size |
| `<url> is over the <n> MB limit` | A file over 30 MB (images) | Pick another Ref |
| `Unsupported image type "<mime>": only JPEG and PNG are decoded locally` | The thumbnail was another format | Report it with the URL |
| `Not a valid PNG: …`, `Refusing PNG with …`, `Refusing interlaced PNG: …` | A damaged or unsafe PNG | Skip the Ref |
| `Refusing JPEG whose scans go over the image more than 64 times` | Each scan goes over the image once for each colour component it names. An ordinary progressive JPEG adds up to about 15. This many would keep the server busy for a long time | Skip the Ref |
| `Refusing JPEG with a scan past the 64 coefficients of a block`, `Refusing JPEG that ends inside a scan header`, `Refusing JPEG with too many scan headers`, `Refusing JPEG whose frame headers ask for more than any image needs`, or `unexpected marker: ffd9` | The file is damaged, was cut short, or was made to keep the server busy | Skip the Ref |
| `Image is <w>×<h>; refusing to decode anything over 4096×4096` | An image too big to decode safely | Skip the Ref |

### Video

These appear when `frames` fails. Every other tool works without ffmpeg.

| Message | Cause | Fix |
|---|---|---|
| `#2 is not a video: it has no video to show frames of` | The Ref is an image | Search with `filters.media: "video"` to get videos |
| `<source> cannot fetch videos, so frames is not available for its refs` | The Source has no video download | Use a Ref from a Source that has one (Pinterest does) |
| `ffmpeg is needed for frames but "ffmpeg" could not be started. Install it (macOS: brew install ffmpeg; other systems: https://ffmpeg.org/download.html) or set BOTTICELLI_FFMPEG to the path of the ffmpeg binary. Every other tool works without it` | ffmpeg is not installed, or `BOTTICELLI_FFMPEG` points to nothing | Install ffmpeg, or set `BOTTICELLI_FFMPEG` to the path of the binary |
| `ffmpeg failed: …` | ffmpeg could not read the file. The message ends with its own reason | Try another Ref. If it keeps failing, report it with the message |
| `ffmpeg timed out after 30000 ms` | One frame took more than 30 seconds | Retry. A slow or busy machine can cause it |

### Library

| Message | Cause | Fix |
|---|---|---|
| `Board name "<name>" leaves nothing usable for a folder name` | The name has no letters, digits or symbols a folder can be named after | Pick another name |
| `Path <path> is outside the library (<root>)` | The Board folder resolves outside the Library, for example through a symlink | Use a folder inside the Library |
| `Path <root> is outside the library: the default Library folder is a symlink. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | `refs/` is a symlink and neither `library` nor `BOTTICELLI_LIBRARY` is set | Set `BOTTICELLI_LIBRARY`, or remove the symlink |
| `Path <root> is outside the project folder (<cwd>): a "library" in botticelli.config.json must stay inside the folder the server runs in, symlinks included. Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose` | `library` in `botticelli.config.json` leaves the working directory, directly or through a symlink | Point `library` inside the project, or set `BOTTICELLI_LIBRARY` to that folder |
| `Path <path> goes through a broken symlink` | A dangling symlink on the path | Remove it |
| `Cannot save "<mime>": not a supported image or video type` | The download was not an image (`jpg`, `png`, `gif`, `webp`, `mp4`) | Check the URL |
| `Image is <n> bytes, over the <max> byte limit` | A file over 30 MB | Pick another Ref |
| `index.json is broken, so this comes from the Sidecars on disk. …` (or `is missing`), in `rebuilt` | A merge conflict or a hand edit broke the index, or it was deleted | Nothing is lost. The next `save` writes a new one. To keep Board names and order, fix the file first ([details](./library-and-moodboards.md#when-indexjson-is-missing-or-broken)) |
| `index.json was broken and was rebuilt from the Sidecars on disk. The broken file is kept as …`, in `rebuilt` | A `save` wrote a new index | Delete the copy when you do not need it |
| `Another process (pid <n> on <host>) is saving to this Library. Try again; if no other botticelli is running, delete <root>/index.lock` | Another session held the Library for more than 10 seconds, or was stopped in the middle | Try again. A lock left behind is taken over within a minute |
| `There is no Board "<name>" in the Library. It has: …` | `library` on an unknown Board | Use one of the names it lists |
| `"<file>" was not written by save, so it is not removed. Delete it by hand if you do not want it` | `remove` on a file whose name or Sidecar is not what `save` writes, or on a symlink | Delete it yourself |
| `… is not in the Board "<name>"` | `remove` on a Ref that Board does not have | List the Board with `library` and use a Handle or file name from there |
| `Board "<name>" has no saved refs` | `moodboard` on an unknown or empty Board | Use the name you gave `save` |
| `<path> is a directory` | A folder sits where `moodboard.html` goes | Rename the folder |

Link: [Library and moodboards](./library-and-moodboards.md#path-confinement-and-safety).

## Background messages (stderr)

| Message | Meaning |
|---|---|
| `[botticelli] cache: <what>: <reason>` | A cache write or prune failed. The call still works |
| `[botticelli] could not save endpoint registry to <file>: <reason>` | A learned endpoint could not be saved. Check the folder's permissions |
| `[botticelli] Hunter: <capability> now uses <Resource>` | The Hunter repaired that Capability and saved the new resource |
| `[botticelli] Hunter: <capability>: <reason>` | A hunt failed. The reasons are the ones in [Pinterest answers](#pinterest-answers) |

## Still stuck

Open an issue with the message and the date. Never paste cookies. A vulnerability goes to a private Security Advisory ([SECURITY.md](../SECURITY.md)). More answers: [FAQ](./faq.md).
