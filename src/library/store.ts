import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';
import type { FetchedImage, Ref } from '../core/types.js';
import { createExclusive } from './files.js';
import { isLibraryFile, type LibraryIndex, openIndex, readIndex, readSidecar, writeIndex } from './index-file.js';
import { withLock } from './lock.js';
import { assertInside, isSlug, MAX_BOARD_NAME, newSlugs, possibleSlugs, sameName } from './paths.js';

/** `<file>.json`: where a saved ref came from, next to the image itself. */
export interface Sidecar {
  ref: Ref;
  /** File name of the image, inside the board folder. */
  file: string;
  mimeType: string;
  bytes: number;
  /** ISO timestamp. */
  savedAt: string;
  palette?: string[];
  dhash?: string;
  /** The URL that actually answered when the image was downloaded. */
  imageUrl: string;
}

export interface SavedRef {
  /** Name of the Board it is in, which may not be the one typed: a slug opens its Board too. */
  board: string;
  path: string;
  sidecarPath: string;
  bytes: number;
  /** Set when this save wrote a new index.json from the Sidecars: what happened, for the user. */
  rebuilt?: string;
}

export interface BoardEntry {
  slug: string;
  name: string;
  files: string[];
}

export interface SaveRefOptions {
  root: string;
  board: string;
  ref: Ref;
  image: FetchedImage;
  extra?: { palette?: string[]; dhash?: string };
  maxBytes?: number;
  /** How long to wait for another process that is saving to the same Library. */
  lockWaitMs?: number;
}

const DEFAULT_MAX_BYTES = 30 * 1024 * 1024;
const MAX_KEY = 60;
/** A Ref's key comes from outside: only this much of it is looked at. */
const MAX_KEY_READ = 300;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
};

function extensionFor(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  const ext = EXTENSIONS[base];
  if (!ext) throw new RefusedError(`Cannot save ${JSON.stringify(mimeType)}: not a supported image or video type`);
  return ext;
}

function safeKey(key: string): string {
  const safe = key
    .slice(0, MAX_KEY_READ)
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_KEY)
    .replace(/-+$/g, '');
  return safe || 'ref';
}

/** Saves within one process take turns here; the lock file (lock.ts) is for the other processes. */
const queues = new Map<string, Promise<unknown>>();
function serialized<T>(root: string, task: () => Promise<T>): Promise<T> {
  const key = path.resolve(root);
  const run = (queues.get(key) ?? Promise.resolve()).then(task, task);
  const tail = run.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

/** The ref's files when the Board already has it. */
async function findSaved(root: string, boards: LibraryIndex['boards'], slug: string, ref: Ref): Promise<SavedRef | undefined> {
  const boardDir = assertInside(root, path.join(root, slug));
  for (const file of boards[slug]?.files ?? []) {
    const sidecar = await readSidecar(root, boardDir, file);
    if (sidecar?.ref?.source !== ref.source || sidecar.ref.key !== ref.key) continue;
    const image = path.join(boardDir, file);
    // An image that was deleted, or swapped for a symlink out of the Library, is not a saved one: save it again.
    if (await isLibraryFile(root, image)) {
      return { board: shownName(boards, slug), path: image, sidecarPath: `${image}.json`, bytes: sidecar.bytes };
    }
  }
  return undefined;
}

export async function saveRef(opts: SaveRefOptions): Promise<SavedRef> {
  const { root, board, ref, image, extra } = opts;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const freeSlugs = newSlugs(board); // refuses an unusable name

  let ext: string;
  try {
    ext = extensionFor(image.mimeType);
    if (image.bytes.byteLength > maxBytes) {
      throw new RefusedError(`Image is ${image.bytes.byteLength} bytes, over the ${maxBytes} byte limit`);
    }
  } catch (err) {
    // Nothing will be written, so no lock and no folder: only a ref that is already there is an answer.
    const { boards } = (await readIndex(root)).index;
    const slug = findBoard(boards, board);
    const saved = slug && (await findSaved(root, boards, slug, ref));
    if (saved) return saved;
    throw err;
  }

  const task = async (check: () => Promise<void>): Promise<SavedRef> => {
    const { index, rebuilt } = await openIndex(root, check);
    const told = rebuilt ? { rebuilt } : {};
    const slug = findBoard(index.boards, board) ?? freeSlugs.find((s) => !index.boards[s]);
    if (!slug) throw new RefusedError(`The folder for Board ${JSON.stringify(board)} is taken by a Board with another name`);
    const boardDir = assertInside(root, path.join(root, slug));
    const saved = await findSaved(root, index.boards, slug, ref);
    if (saved) return { ...saved, ...told };
    const entry = index.boards[slug] ?? { name: board, files: [] };
    // A rebuilt Board gets its name back from the first save that types it; its slug is not that name.
    if (!entry.name && board !== slug) entry.name = board;
    index.boards[slug] = entry;

    await mkdir(boardDir, { recursive: true });
    assertInside(root, boardDir);

    const last = Math.max(0, ...entry.files.map((f) => Number(/^(\d+)_/.exec(f)?.[1] ?? 0)));
    const base = `${String(last + 1).padStart(2, '0')}_${safeKey(ref.key)}`;

    // Both files are created exclusively (lstat check, then O_EXCL), so a planted file or
    // dangling symlink on either name only moves us on to the next suffix.
    let file = '';
    let filePath = '';
    let sidecarPath = '';
    let sidecar!: Sidecar;
    for (let n = 1; ; n++) {
      file = `${base}${n === 1 ? '' : `-${n}`}.${ext}`;
      filePath = path.join(boardDir, file);
      sidecarPath = `${filePath}.json`;
      sidecar = {
        ref,
        file,
        mimeType: image.mimeType,
        bytes: image.bytes.byteLength,
        savedAt: new Date().toISOString(),
        ...(extra?.palette ? { palette: extra.palette } : {}),
        ...(extra?.dhash ? { dhash: extra.dhash } : {}),
        imageUrl: image.url,
      };
      if (!(await createExclusive(filePath, image.bytes))) continue;
      let sidecarCreated = false;
      try {
        sidecarCreated = await createExclusive(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`);
      } catch (err) {
        await rm(filePath, { force: true });
        throw err;
      }
      if (sidecarCreated) break;
      await rm(filePath, { force: true });
    }

    try {
      entry.files.push(file);
      await writeIndex(root, index, check);
    } catch (err) {
      await rm(filePath, { force: true });
      await rm(sidecarPath, { force: true });
      throw err;
    }
    return { board: shownName(index.boards, slug), path: filePath, sidecarPath, bytes: sidecar.bytes, ...told };
  };
  return serialized(root, () => withLock(root, task, opts.lockWaitMs));
}

/** One saved ref: its image, which exists inside the Library, and its Sidecar. */
export interface SavedEntry {
  path: string;
  sidecar: Sidecar;
}

/**
 * The name a Board is shown under, which always opens this same Board: the stored name, or the slug when a
 * hand-edited name would lead to another Board or to none.
 */
function shownName(boards: LibraryIndex['boards'], slug: string): string {
  const name = boards[slug]!.name;
  if (name.length > MAX_BOARD_NAME || (name !== slug && boards[name])) return slug;
  try {
    return possibleSlugs(name).find((s) => boards[s]?.name === name) === slug ? name : slug;
  } catch {
    return slug;
  }
}

/**
 * The folder of the Board a typed name or slug opens. A Board with the same slug and a different name is not
 * it: refs would land in it unseen. Only the few folders the name can have are compared, so a big index stays cheap.
 */
function findBoard(boards: LibraryIndex['boards'], typed: string): string | undefined {
  if (isSlug(typed) && boards[typed]) return typed;
  const candidates = possibleSlugs(typed).filter((slug) => boards[slug]);
  return (
    candidates.find((slug) => boards[slug]!.name === typed) ??
    candidates.find((slug) => sameName(shownName(boards, slug), typed)) ??
    // A rebuilt index has no names. The folder with the hash of this name is surely its own; the others are where it would go.
    [newSlugs(typed)[1]!, ...candidates].find((slug) => boards[slug]?.name === '') ??
    Object.keys(boards).find((slug) => boards[slug]!.name === typed && isSlug(slug))
  );
}

/** The folder a Board has, or would get: checked to be inside the Library before anything is downloaded for it. */
export async function boardFolder(root: string, board: string): Promise<string> {
  const { boards } = (await readIndex(root)).index;
  return assertInside(root, path.join(root, findBoard(boards, board) ?? newSlugs(board)[0]!));
}

/** A Board that was opened: its name, its folder and its saved refs in index order. */
export interface OpenBoard {
  name: string;
  dir: string;
  saved: SavedEntry[];
  /** Set when index.json is missing or broken and the refs were found by their Sidecars: what to tell the user. */
  rebuilt?: string;
}

export interface OpenLibrary {
  boards: BoardEntry[];
  /** Undefined when there is no such Board. An entry whose image or Sidecar is missing, broken or outside the Library is left out. */
  read: (board: string) => Promise<OpenBoard | undefined>;
  rebuilt?: string;
}

/** The Library as it is now, from one reading of the index. Writes nothing. */
export async function openLibrary(root: string): Promise<OpenLibrary> {
  const { index, rebuilt } = await readIndex(root);
  const { boards } = index;
  const told = rebuilt ? { rebuilt } : {};
  return {
    ...told,
    // A hand-made key that is not a slug opens another board, or none: left out.
    boards: Object.entries(boards)
      .filter(([key]) => isSlug(key))
      .map(([slug, { files }]) => ({ slug, name: shownName(boards, slug), files: [...files] })),
    async read(board) {
      const slug = findBoard(boards, board);
      const dir = assertInside(root, path.join(root, slug ?? newSlugs(board)[0]!));
      if (!slug) return undefined;
      const saved: SavedEntry[] = [];
      for (const file of boards[slug]!.files) {
        const sidecar = await readSidecar(root, dir, file);
        const image = path.join(dir, file);
        if (sidecar && (await isLibraryFile(root, image))) saved.push({ path: image, sidecar });
      }
      return { name: shownName(boards, slug), dir, saved, ...told };
    },
  };
}

/** One Board, for whoever needs no other. */
export async function readBoard(root: string, board: string): Promise<OpenBoard | undefined> {
  return (await openLibrary(root)).read(board);
}

/** Sidecars of a board, in index order. A missing board is empty. */
export async function listBoard(root: string, board: string): Promise<Sidecar[]> {
  return ((await readBoard(root, board))?.saved ?? []).map((s) => s.sidecar);
}

/** Every board in the library, as recorded in index.json, or found by its Sidecars when that is missing or broken. */
export async function listBoards(root: string): Promise<BoardEntry[]> {
  return (await openLibrary(root)).boards;
}
