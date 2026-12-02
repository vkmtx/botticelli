<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# Library and moodboards

![TAB. IV — Thesaurus](assets/plates/tab-iv-thesaurus.jpg)

> **Status:** the Library store and the disk cache are built (M3a). The `save` and `moodboard` tools and the moodboard page are planned (M3b, #4).

## In one minute

The Library is a folder of saved Refs. Each Board is a subfolder. Every saved image sits next to a JSON Sidecar that records where it came from, so you can credit the creator later. An `index.json` lists the boards. Saving is safe by design: nothing is written outside the Library, nothing is overwritten, and a half-finished save is rolled back. A separate disk cache holds search pages and thumbnails, and is not part of your Library.

## Layout on disk

By default the Library is `refs/` in the current working directory (`libraryRoot` resolves `<cwd>/refs`). A configured directory is also accepted by the code. The config file that will set it is planned ([Configuration](./configuration.md)).

```text
refs/
  index.json
  warm-light/
    01_1128714725389331478.jpg
    01_1128714725389331478.jpg.json
    02_3f9a1c2b7d4e5f60.jpg
    02_3f9a1c2b7d4e5f60.jpg.json
    moodboard.html            (planned, M3b)
  poster-typography/
    ...
```

Naming rules:

- A Board folder is the Board name as a slug: Unicode NFKC, lowercase, only `a-z`, `0-9`, `-` and `_`, other runs become `-`, at most 60 characters. A name that leaves nothing usable is refused.
- A file is `NN_<key>.<ext>`. `NN` is the highest number already in that Board plus one, with at least two digits. `<key>` is the Ref's `key` cleaned to `A-Z a-z 0-9 - _`, at most 60 characters.
- The extension comes from the MIME type: `jpg`, `png`, `gif`, `webp` or `mp4`. Any other type is refused.
- The Sidecar is the file name plus `.json`.

Saving a Ref that is already in the Board (same `source` and `key`) writes nothing and returns the existing file.

## Sidecar fields

```json
{
  "ref": {
    "source": "pinterest",
    "key": "1128714725389331478",
    "id": "1128714725389331478",
    "pageUrl": "https://www.pinterest.com/pin/1128714725389331478/",
    "imageUrl": "https://i.pinimg.com/originals/aa/bb/cc/hash.jpg",
    "width": 1200,
    "height": 1600,
    "sourceDomain": "example.com",
    "sourceLink": "https://example.com/post",
    "author": "someone",
    "collection": { "name": "App design", "url": "https://www.pinterest.com/user/app-design/" }
  },
  "file": "01_1128714725389331478.jpg",
  "mimeType": "image/jpeg",
  "bytes": 183422,
  "savedAt": "2026-12-02T20:15:00.000Z",
  "palette": ["#3a2a1c", "#efe3c8", "#c47b6c", "#62809b", "#d2a653"],
  "dhash": "9f3a5c2b1e7d4a60",
  "imageUrl": "https://i.pinimg.com/736x/aa/bb/cc/hash.jpg"
}
```

| Field | Meaning |
|---|---|
| `ref` | The whole `Ref` as it was when saved. This is the origin and credit: `pageUrl`, `sourceLink`, `sourceDomain`, `author`, `collection` |
| `file` | The image file name inside the Board folder |
| `mimeType`, `bytes` | What was written |
| `savedAt` | ISO timestamp |
| `palette`, `dhash` | Present when the caller gave them (the pipeline computes both) |
| `imageUrl` | The URL that actually answered the download, after size fallbacks. It can differ from `ref.imageUrl` |

## `index.json`

```json
{
  "version": 1,
  "boards": {
    "warm-light": { "name": "warm light", "files": ["01_1128714725389331478.jpg", "02_3f9a1c2b7d4e5f60.jpg"] }
  }
}
```

The key is the slug. `name` is the name you typed. `files` is the order of saving. It is plain data: you may edit it. The code does not trust it. A listed file name must be a bare name (no path), and its sidecar must resolve inside the Library, or it is skipped.

Reading functions: `listBoards(root)` returns every Board in the index. `listBoard(root, board)` returns the Sidecars of one Board in index order, and an empty list for an unknown Board.

An `index.json` that is not valid JSON, or has an unexpected shape, stops the save with an error that tells you to fix or delete it. It is never silently replaced.

## Path confinement and safety

Saving writes files, so it is built defensively. These rules are tested in `test/library/`.

| Rule | How |
|---|---|
| Nothing outside the Library | `assertInside` refuses a path that leaves the root, by `..` or an absolute path, and again after resolving symlinks of the nearest existing parent |
| No broken symlinks | A dangling symlink on the path is refused: the code never trusts where it points |
| No overwriting | Files are created with exclusive create (`O_EXCL`), which never follows a symlink. If the name is taken, a suffix is added (`-2`, `-3`, ...) |
| No half saves | The image and its sidecar are created together. If the sidecar or the index update fails, the files are removed |
| Atomic index | `index.json` is written to a temporary file and renamed over the old one |
| Size limit | 30 MB per file by default (`maxBytes` option). A bigger file is refused |
| Safe board names | A board called `__proto__` or `constructor` is an ordinary key, not a prototype hazard |
| Known types only | Only the five MIME types above are written |

One limit to know: saves inside one process take turns, so `index.json` does not lose updates. Two processes saving to the same Library at the same time are not coordinated.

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

The TTLs are not in the cache code. The server will choose them. The plan is 24 hours for search pages and 7 days for thumbnails (planned, M3b). Today no Source writes to the cache.

## Moodboards

> **Status:** planned (M3b, #4). This describes the design.

A Moodboard is a static HTML page for one Board: the saved Refs, the consolidated palette and the credits. It will be written to `refs/<board>/moodboard.html`.

- The Refs and credits come from the Board's Sidecars.
- The consolidated palette comes from `mergePalettes`, which is built.
- The look follows the identity in [Visual identity](./brand.md): Charta paper, Sepia ink, one red rule.
- It is plain HTML and CSS you can open from disk or host anywhere.

## Troubleshooting / FAQ

**`Path … is outside the library`.** You passed a path that leaves the Library, or one of its folders is a symlink pointing elsewhere. Use a path inside the Library.

**`index.json is not valid JSON`.** Fix the file by hand or delete it. Deleting it forgets the Board list, not the files. A saved file you want back in the index must be re-saved.

**`Cannot save "text/html"`.** The download was not an image. Check the URL.

**A file has a `-2` suffix.** The first name was taken, maybe by a file you added by hand. The suffix is by design: nothing is overwritten.

**Can I put the Library in git?** Yes. The repo's own `.gitignore` ignores `/refs/` only for local testing. Keep the sidecars with the images: they hold the credit.

**Can I move or rename a Board folder?** Do not. `index.json` lists the folder by its slug.

**Where is my cache?** `~/.cache/botticelli`, or `BOTTICELLI_CACHE_DIR`. It is safe to delete.
