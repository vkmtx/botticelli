import { randomBytes } from 'node:crypto';
import { type FileHandle, lstat, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';
import type { FetchedImage, Ref } from '../core/types.js';
import { assertInside, boardSlug } from './paths.js';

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
  path: string;
  sidecarPath: string;
  bytes: number;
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
}

interface LibraryIndex {
  version: 1;
  boards: Record<string, { name: string; files: string[] }>;
}

const DEFAULT_MAX_BYTES = 30 * 1024 * 1024;
const MAX_KEY = 60;
/** Longest Board name a tool takes. */
export const MAX_BOARD_NAME = 120;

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
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_KEY)
    .replace(/-+$/g, '');
  return safe || 'ref';
}

const indexPath = (root: string) => path.join(root, 'index.json');

/** Refuses an index.json that is a symlink out of the Library: a cloned project can ship one. */
async function readIndex(root: string): Promise<LibraryIndex> {
  assertInside(root, indexPath(root));
  let text: string;
  try {
    text = await readFile(indexPath(root), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, boards: cleanBoards({}) };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${indexPath(root)} is not valid JSON; fix or delete it before saving more refs`);
  }
  const boards = (parsed as Partial<LibraryIndex> | null)?.boards;
  if (!boards || typeof boards !== 'object' || Array.isArray(boards)) {
    throw new Error(`${indexPath(root)} has an unexpected shape; fix or delete it before saving more refs`);
  }
  return { version: 1, boards: cleanBoards(boards) };
}

/**
 * Null-prototype map, so a board slug like `constructor` or `__proto__` is an ordinary key.
 * Entries with an unexpected shape are dropped; non-string file names are ignored.
 */
function cleanBoards(raw: object): LibraryIndex['boards'] {
  const boards: LibraryIndex['boards'] = Object.create(null);
  for (const [slug, entry] of Object.entries(raw)) {
    const { name, files } = (entry ?? {}) as { name?: unknown; files?: unknown };
    if (typeof name !== 'string' || !Array.isArray(files)) continue;
    boards[slug] = { name, files: files.filter((f): f is string => typeof f === 'string') };
  }
  return boards;
}

async function writeIndexAtomic(root: string, index: LibraryIndex): Promise<void> {
  const target = indexPath(root);
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(index, null, 2)}\n`);
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * index.json is plain data a user or another tool may edit, so a listed file name is never
 * trusted: it must be a bare name, and its sidecar must resolve (symlinks included) inside
 * the Library. Anything else is skipped.
 */
async function readSidecar(root: string, boardDir: string, file: string): Promise<Sidecar | undefined> {
  if (!file || file === '.' || file === '..' || file !== path.basename(file) || file.includes('\\')) return undefined;
  if (/\p{Surrogate}/u.test(file)) return undefined; // half a character: no URL can hold it
  try {
    const sidecarPath = assertInside(root, path.join(boardDir, `${file}.json`));
    return JSON.parse(await readFile(sidecarPath, 'utf8')) as Sidecar;
  } catch {
    return undefined;
  }
}

/** Saves within one process take turns, so index.json never loses an update. */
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

/** True when anything sits on the name, a dangling symlink included (lstat does not follow it). */
async function nameTaken(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * Creates a file that must not exist yet; false when the name is taken. On POSIX, O_EXCL alone
 * refuses a symlink on the name. On Windows it did not: a dangling symlink on the name was not
 * seen as taken (#29), so the name is checked with lstat first.
 */
async function createExclusive(file: string, data: Uint8Array | string): Promise<boolean> {
  if (await nameTaken(file)) return false;
  let handle: FileHandle;
  try {
    handle = await open(file, 'wx');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
  return true;
}

export async function saveRef(opts: SaveRefOptions): Promise<SavedRef> {
  const { root, board, ref, image, extra } = opts;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const slug = boardSlug(board);
  const boardDir = path.join(root, slug);
  assertInside(root, boardDir);

  return serialized(root, async () => {
    const index = await readIndex(root);
    let entry = index.boards[slug];
    if (!entry) {
      entry = { name: board, files: [] };
      index.boards[slug] = entry;
    }

    for (const file of entry.files) {
      const sidecar = await readSidecar(root, boardDir, file);
      if (sidecar?.ref?.source !== ref.source || sidecar.ref.key !== ref.key) continue;
      // An image that was deleted, or swapped for a symlink out of the Library, is not a saved one: save it again.
      if (await isLibraryFile(root, path.join(boardDir, file))) {
        return { path: path.join(boardDir, file), sidecarPath: path.join(boardDir, `${file}.json`), bytes: sidecar.bytes };
      }
    }

    const ext = extensionFor(image.mimeType);
    if (image.bytes.byteLength > maxBytes) {
      throw new RefusedError(`Image is ${image.bytes.byteLength} bytes, over the ${maxBytes} byte limit`);
    }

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
      await writeIndexAtomic(root, index);
    } catch (err) {
      await rm(filePath, { force: true });
      await rm(sidecarPath, { force: true });
      throw err;
    }
    return { path: filePath, sidecarPath, bytes: sidecar.bytes };
  });
}

/** True for a file whose real place, symlinks followed, is inside the Library. */
async function isLibraryFile(root: string, file: string): Promise<boolean> {
  try {
    return (await stat(assertInside(root, file))).isFile();
  } catch {
    return false;
  }
}

/** One saved ref: its image, which exists inside the Library, and its Sidecar. */
export interface SavedEntry {
  path: string;
  sidecar: Sidecar;
}

/**
 * A board's saved refs, in index order; undefined when there is no such board. An entry whose image or
 * Sidecar is missing, broken or outside the Library is left out.
 */
export async function readBoard(root: string, board: string): Promise<{ name: string; saved: SavedEntry[] } | undefined> {
  const slug = boardSlug(board);
  const boardDir = path.join(root, slug);
  assertInside(root, boardDir);
  const entry = (await readIndex(root)).boards[slug];
  if (!entry) return undefined;
  const saved: SavedEntry[] = [];
  for (const file of entry.files) {
    const sidecar = await readSidecar(root, boardDir, file);
    const image = path.join(boardDir, file);
    if (sidecar && (await isLibraryFile(root, image))) saved.push({ path: image, sidecar });
  }
  return { name: usableName(slug, entry.name), saved };
}

/** Sidecars of a board, in index order. A missing board is empty. */
export async function listBoard(root: string, board: string): Promise<Sidecar[]> {
  return ((await readBoard(root, board))?.saved ?? []).map((s) => s.sidecar);
}

/** The board's name, or its slug when a hand-edited name would no longer lead back to this board. */
function usableName(slug: string, name: string): string {
  try {
    return name.length <= MAX_BOARD_NAME && boardSlug(name) === slug ? name : slug;
  } catch {
    return slug;
  }
}

/** Every board in the library, as recorded in index.json. A hand-made key that is not a slug opens another board, or none: left out. */
export async function listBoards(root: string): Promise<BoardEntry[]> {
  const { boards } = await readIndex(root);
  const isSlug = (key: string) => {
    try {
      return boardSlug(key) === key;
    } catch {
      return false;
    }
  };
  return Object.entries(boards).filter(([key]) => isSlug(key)).map(([slug, { name, files }]) => ({ slug, name: usableName(slug, name), files: [...files] }));
}
