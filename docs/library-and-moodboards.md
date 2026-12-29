<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Library and moodboards

![TAB. IV — Thesaurus](assets/plates/tab-iv-thesaurus.jpg)

> **Status:** the Library store, the disk cache, the Moodboard page and the `save`, `remove`, `moodboard` and `library` tools are built (M3a, M3b). The examples were captured from the real server on 2026-12-02.

## In one minute

The Library is a folder of saved Refs. Each Board is a subfolder. Every saved image sits next to a JSON Sidecar that records where it came from, so you can credit the creator later. An `index.json` lists the boards. The `remove` tool takes a Ref out again. Saving is safe by design: nothing is written outside the Library, nothing is overwritten, and a half-finished save is rolled back. A separate disk cache holds search pages and thumbnails, and is not part of your Library.

## Layout on disk

By default the Library is `refs/` in the current working directory (`libraryRoot` resolves `<cwd>/refs`). The `library` key in `botticelli.config.json` sets another folder inside the working directory ([Configuration](./configuration.md#project-config-file-botticelliconfigjson)), and `BOTTICELLI_LIBRARY` in the server's environment wins over both and may point anywhere ([Configuration](./configuration.md#environment-variables-built)).

```text
refs/
  index.json
  warm-light/
    01_1128714725389331478.jpg
    01_1128714725389331478.jpg.json
    02_3f9a1c2b7d4e5f60.png
    02_3f9a1c2b7d4e5f60.png.json
    moodboard.html            (written by the moodboard tool)
  poster-typography/
    ...
```

Naming rules:

- A Board folder is the Board name as a slug: accents removed (`Ação` becomes `acao`), lowercase, only `a-z`, `0-9`, `-` and `_`, any other run, dashes included, becomes one `-` (`Black & White` is `black-white`), at most 60 characters. A name of more than 120 characters is refused, and so is one with no letter, digit or symbol to use.
- When a slug would lose more than accents and punctuation, it gets a short hash of the name: `日本 2026` becomes `2026-2309553b`, and `ポスター` becomes `board-` plus its hash. The same happens to a name cut at 60 characters and to a name Windows keeps for devices (`con`, `nul`, `com1`).
- Two different names never share a Board. When the slug belongs to a Board with another name, the new Board gets the hash too: after `Pôster` takes `poster`, `Póster` becomes `poster-` plus its hash. Case, spacing and dashes do not make a different name. A name typed with no accents opens the Board that has them: `acao grafica` opens `Ação Gráfica`, unless `acao grafica` is a Board of its own. That holds for a Board made by 0.5.0 and for a long name too.
- To find a Board, type its name or its slug (the folder name). A Board made by 0.5.0 or earlier keeps its folder: `Ação` still opens `a-o` in a Library that has it. Nothing is moved or renamed.
- A file is `NN_<key>.<ext>`. `NN` is the highest number already in that Board plus one, with at least two digits. `<key>` is the Ref's `key` cleaned to `A-Z a-z 0-9 - _`, at most 60 characters.
- The extension comes from the MIME type: `jpg`, `png`, `gif`, `webp` or `mp4`. Any other type is refused.
- The Sidecar is the file name plus `.json`.

Saving a Ref that is already in the Board (same `source` and `key`) writes nothing and returns the existing file. With a `note`, only the note in its Sidecar changes. If you deleted that image, it is downloaded and saved again.

## Sidecar fields

A real Sidecar, written by `save` on 2026-12-02 for a pin that was saved by its URL:

```json
{
  "ref": {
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
  },
  "file": "01_1128714725389331478.jpg",
  "mimeType": "image/jpeg",
  "bytes": 19340,
  "savedAt": "2026-12-03T02:54:38.421Z",
  "palette": ["#e7e3ef", "#fbfbfa", "#3c393f", "#9579c9", "#e8aa7c"],
  "dhash": "3096acca8ecc7196",
  "imageUrl": "https://i.pinimg.com/originals/30/60/8b/30608b7df4499769fea5216ad87f1372.jpg"
}
```

| Field | Meaning |
|---|---|
| `ref` | The whole `Ref` as it was when saved. This is the origin and credit: `pageUrl`, `sourceLink`, `sourceDomain`, `author`, `collection` |
| `file` | The image file name inside the Board folder |
| `mimeType`, `bytes` | What was written |
| `savedAt` | ISO timestamp |
| `palette`, `dhash` | Present when the caller gave them (the pipeline computes both) |
| `note` | Why you saved it, up to 500 characters. Present when `save` got a `note`. You may edit it |
| `imageUrl` | The URL that actually answered the download, after size fallbacks. It can differ from `ref.imageUrl` |

`ref.author` is the Pinterest account that pinned the image, often a collector and not the creator. `ref.sourceLink` is the page the pin points to. Use both when you credit, and see [Credit your references](./recipes.md#credit-your-references).

## `index.json`

```json
{
  "version": 1,
  "boards": {
    "warm-light": { "name": "warm light", "files": ["01_1128714725389331478.jpg"] }
  }
}
```

The key is the slug. `name` is the name you typed. `files` is the order of saving. It is plain data: you may edit it. The code does not trust it. A listed file name must be a bare name (no path), and its image and sidecar must exist inside the Library, or it is skipped. If you change `name` to something that gives another slug, or that holds a line break or another control character, the tools show the slug instead, so that what you see always opens the Board. The new name opens it too.

An agent reads the Library with the [`library`](./tools.md#library) tool. Reading functions: `listBoards(root)` returns every Board in the index. `readBoard(root, board)` returns a Board's name, folder and saved Refs with their paths, or `undefined` when there is none. `listBoard(root, board)` returns the Sidecars of one Board in index order, and an empty list for an unknown Board.

### When `index.json` is missing or broken

A merge conflict can break it, and you may delete it by accident. Then the list is made again from the Sidecars on disk, and the tool result says so in `rebuilt`:

- `library` and `moodboard` use the list in memory. They never write `index.json`.
- The next `save`, or `remove` that takes something out, writes a new `index.json`. A broken one is first kept beside it as `index.json.broken-<time>`. Delete that copy when you do not need it.
- The new list holds only the images that `save` named, that exist, and that have a valid Sidecar, all inside the Library. They are in file-number order.
- A Sidecar does not hold the name of its Board, so a rebuilt Board shows its slug. Its old name still opens it, and comes back with the next Ref you save under it. Type the name with its accents: the first name you save under that is not the slug becomes the Board's name. If that is `acao grafica`, the Board is called that from then on, and `Ação Gráfica` makes a new one.
- A Library with no saved Refs stays empty.

## Using a saved Ref again

A saved Ref does not need its Source any more:

- `look` shows the saved image, scaled down, when the Source cannot give it: a pin was taken down, or the network is off.
- `save` to another Board copies the image, its palette and its dhash. The note stays with the first Board.
- `palette` reads the thumbnail, and answers with the palette in the Sidecar when the thumbnail cannot be fetched.

The image is used only when it is inside the Library, is a JPEG, PNG, GIF or WebP file as long as its Sidecar says, and the Sidecar names the same Source, key and image URL as the Ref. `look` cannot decode WebP, GIF or a very large image (over 4096 px, a JPEG of roughly 10 megapixels and up, or a JPEG whose scans go over the image more than 64 times), so those fail with the Source's own error. `palette` still answers for them with the colours in the Sidecar. An image from the Library never enters the shared cache. The reasons are in [ADR 0007](./adr/0007-saved-images-stand-for-their-refs.md).

## Path confinement and safety

Saving writes files, and a cloned project can ship a Library, so both ways are built defensively. These rules are tested in `test/library/` and `test/server/library.test.ts`.

| Rule | How |
|---|---|
| Nothing outside the Library | `assertInside` refuses a path that leaves the root, by `..` or an absolute path, and again after resolving symlinks of the nearest existing parent |
| A config-file Library stays in the project | A `library` from `botticelli.config.json` must stay inside the working directory, lexically and after resolving symlinks of the root or its nearest existing parent; otherwise the MCP server's `save`, `remove`, `moodboard` and `library` refuse (`outside the project folder`). Only `BOTTICELLI_LIBRARY` may point outside, a symlink included |
| A symlinked default root is refused | When neither `library` in the config nor `BOTTICELLI_LIBRARY` is set, `save`, `remove`, `moodboard` and `library` refuse (`outside the library`) if `refs/` itself is a symlink |
| Nothing read from outside | An `index.json`, an image or a Sidecar that is a symlink out of the Library is refused or skipped, and the `library` tool never returns its path |
| A Source beats a Sidecar | A Ref read from a Sidecar never replaces, behind a Handle, what the Source itself said about that Ref |
| No broken symlinks | A dangling symlink on the path is refused: the code never trusts where it points |
| No overwriting | A save first checks the name with `lstat`, so anything on it, a dangling symlink included, counts as taken. Then the file is created with exclusive create (`O_EXCL`). If the name is taken, a suffix is added (`-2`, `-3`, ...) |
| No half saves | The image and its sidecar are created together. If the sidecar or the index update fails, the files are removed |
| Only its own files are deleted | `remove` deletes a file only when it is listed for that Board, its name and its Sidecar are what `save` writes, and it is a regular file in the Board's own folder. A symlink, a Board folder and any other file are refused |
| Atomic index | `index.json` is written to a temporary file and renamed over the old one. A broken one is copied to `index.json.broken-<time>` before it is replaced |
| One change at a time | A `save` or `remove` holds `index.lock` in the Library root while it changes files, so two processes never lose each other's entries |
| Size limit | 30 MB per file by default (`maxBytes` option). A bigger file is refused |
| Safe board names | A board called `__proto__` or `constructor` is an ordinary key, not a prototype hazard |
| Bounded names | The length of a Board name, an `index.json` key or a Ref's key is checked or cut before anything else is done with it. An index entry whose key is too long is skipped |
| Known types only | Only the five MIME types above are written |

Two agent sessions in the same project can save at the same time. Each save creates `index.lock` with its process id, host name and time, and removes it when it is done, a few milliseconds later. The download happens before that, so it blocks nobody. Another save waits up to 10 seconds and then fails with an error that names the process and the file. A lock left by a process that ended is taken over: after 2 seconds when that process ran on this machine, after 60 seconds otherwise. While that happens you may see `index.lock.2` for a moment. Version 0.5.0 and earlier do not know the lock, so do not mix them with a newer one on the same Library.

Downloads are a separate step. `fetchImage` only accepts HTTPS URLs on the Source's own CDN hosts ([Sources](./sources.md#hosts-the-code-talks-to)).

## The cache

The cache is for pages and thumbnails you will likely fetch again. It is not the Library. Deleting it loses nothing you saved.

| Property | Value |
|---|---|
| Directory | `BOTTICELLI_CACHE_DIR`, else `~/.cache/botticelli` |
| Layout | `<dir>/<namespace>/<sha256 of namespace+key>.json` or `.bin` |
| Permissions | Folders `0700`, files `0600` |
| Namespace | Must match `[A-Za-z0-9][A-Za-z0-9._-]*`. Otherwise `RefusedError` |
| TTL | Set by the caller on each write. JSON entries need one. Byte entries without a TTL never expire |
| Size cap | 200 MB across all namespaces |
| Pruning | After a write, at most once a minute: oldest files (by modification time) are removed until the total fits. Temporary files older than 60 s are removed |
| Bad entries | An expired, truncated or malformed entry is deleted and treated as a miss |
| Write errors | Logged to stderr as `[botticelli] cache: …`. They never fail the call |

The TTLs are not in the cache code. The server chooses them: 24 hours for search pages (namespace `search`) and 7 days for thumbnails (namespaces `thumb-thumb`, `thumb-medium` and `thumb-large`, one per size). A search page is keyed by the Source, the query, the limit, the cursor and the filters. The Pinterest source does not use the cache by itself. Only the server does.

## Moodboards

> **Status:** built (M3b, #4).

A Moodboard is a static HTML page for one Board: the saved Refs, the consolidated palette and the credits. The `moodboard` tool writes it to `refs/<board>/moodboard.html` and returns `{ path, refs, palette }`. Run the tool again after you save more Refs, and it replaces the page. It never touches the images, the Sidecars or `index.json`.

![A Moodboard page for the poster typography Board: the combined palette, the numbered Refs with their credits](assets/examples/moodboard.jpg)

- The Refs and credits come from the Board's Sidecars. A Ref whose image is missing is left out. A Board with no saved Refs is an error (`Board "<name>" has no saved refs`).
- The consolidated palette (headed *Palettæ*) comes from `mergePalettes`. It uses the palette in each Sidecar.
- The look follows the identity in [Visual identity](./brand.md): Charta paper, Sepia ink, one red rule under the title.
- The Refs sit in columns: 4 on a wide screen, 2 under 700 px and 1 under 400 px. Each has a number (`Tab. 01`), its title, its author, a link to its source site, your note when there is one, and its own swatches.
- The credits list (headed *Fontes*) is at the foot, numbered like the Refs. Each line has the author, the source link and the Pinterest page when the Ref has one:

```html
<li value="1">candidasintbk &middot; source <a href="https://trimrly.com/tajqH" rel="noopener noreferrer">https://trimrly.com/tajqH</a></li>
```

- It is plain HTML and CSS, with no script. Images are linked by relative file name, so you can open the page from disk or host the whole Board folder anywhere.
- Text from a Sidecar, the note included, is escaped. A link is made only for `http:` and `https:` addresses.
- It asks for two fonts, Cinzel and EB Garamond, from Google Fonts. Offline, or if the request is blocked, the page falls back to Georgia. The server itself makes no such request. Your browser does, when you open the page.
- The page is written to a temporary file and renamed, so a symlink at `moodboard.html` is replaced, not followed.
- The `save` tool downloads the image of a Ref at its original size, so a video Ref is saved as its still image.

## Troubleshooting / FAQ

**`Path … is outside the library`.** You passed a path that leaves the Library, or one of its folders is a symlink pointing elsewhere. Use a path inside the Library.

**A result says `index.json is broken` or `is missing`.** You lose nothing: the Refs were found by their Sidecars, and the next `save` writes a new `index.json`. To keep the Board names and an order you changed by hand, fix the file yourself before you save ([details](#when-indexjson-is-missing-or-broken)).

**`Another process … is saving to this Library`.** Another session is writing, or one was stopped in the middle. Try again: a lock left behind is taken over within a minute. If no other botticelli is running, you can delete `index.lock`.

**`Cannot save "text/html": not a supported image or video type`.** The download was not an image. Check the URL. A CDN page that is not a picture usually stops earlier, with `<url> answered with text/html, not an image`.

**A file has a `-2` suffix.** The first name was taken, maybe by a file you added by hand. The suffix is by design: nothing is overwritten.

**Can I put the Library in git?** Yes. The repo's own `.gitignore` ignores `/refs/` only for local testing. Keep the sidecars with the images: they hold the credit.

**How do I take a Ref out of a Board?** Ask the agent, which uses [`remove`](./tools.md#remove). You can also delete the image and its Sidecar yourself: an entry with no image is left out.

**Can I move or rename a Board folder?** Do not. `index.json` lists the folder by its slug.

**Where is my cache?** `~/.cache/botticelli`, or `BOTTICELLI_CACHE_DIR`. It is safe to delete.

More messages are in [Troubleshooting](./troubleshooting.md#library). More questions are in the [FAQ](./faq.md#library).
