import type { Stats } from 'node:fs';
import { lstat, mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';
import type { FetchedImage, Ref } from '../core/types.js';
import { createExclusive, replaceFile, retryBusy } from './files.js';
import { isLibraryFile, isSavedFile, isSavedName, type LibraryIndex, loadIndex, openIndex, readIndex, readSidecar, repairIndex, writeIndex } from './index-file.js';
import { withLock } from './lock.js';
import { assertInside, isSlug, MAX_BOARD_NAME, newSlugs, possibleSlugs, sameName, sameWithoutAccents } from './paths.js';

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
  /** Why it was saved, in the user's words. */
  note?: string;
  /** The URL that actually answered when the image was downloaded. */
  imageUrl: string;
}

export interface SavedRef {
  /** Name of the Board it is in, which may not be the one typed: a slug opens its Board too. */
  board: string;
  path: string;
  sidecarPath: string;
  bytes: number;
  /** True when this save made the Board. */
  created?: boolean;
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
  /** Kept in the Sidecar. On a ref that is already saved it replaces the note, and nothing else changes. */
  note?: string;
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

/** Changes within one process take turns here; the lock file (lock.ts) is for the other processes. */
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

/** Runs the task while nobody else changes the Library: not in this process, and not in another. */
const locked = <T>(root: string, task: (check: () => Promise<void>) => Promise<T>, waitMs?: number): Promise<T> =>
  serialized(root, () => withLock(root, task, waitMs));

/** The ref's files when the Board already has it. */
async function findSaved(root: string, boards: LibraryIndex['boards'], slug: string, ref: Pick<Ref, 'source' | 'key'>): Promise<SavedRef | undefined> {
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
  const { root, board, ref, image, extra, note } = opts;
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
    if (saved) {
      if (note !== undefined) await writeNote(root, saved, note, check);
      return { ...saved, ...told };
    }
    const created = !index.boards[slug];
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
        ...(note === undefined ? {} : { note }),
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
    return { board: shownName(index.boards, slug), path: filePath, sidecarPath, bytes: sidecar.bytes, ...(created ? { created } : {}), ...told };
  };
  return locked(root, task, opts.lockWaitMs);
}

/** One saved ref: its image, which exists inside the Library, and its Sidecar. */
export interface SavedEntry {
  path: string;
  sidecar: Sidecar;
}

/**
 * The name a Board is shown under, which always opens this same Board: the stored name, or the slug when a
 * hand-edited name would lead to another Board or to none, or has a line break or another control character.
 */
function shownName(boards: LibraryIndex['boards'], slug: string): string {
  const name = boards[slug]!.name;
  if (name.length > MAX_BOARD_NAME || /\p{Cc}/u.test(name) || (name !== slug && boards[name])) return slug;
  try {
    return possibleSlugs(name).find((s) => boards[s]?.name === name) === slug ? name : slug;
  } catch {
    return slug;
  }
}

/**
 * The folder of the Board a typed name or slug opens. A Board with the same slug and a different name is not
 * it: refs would land in it unseen. The few folders the name can have come first. A name typed without its accents
 * says nothing about the folder 0.5.0 made, or about a hash, so after those every Board is compared.
 */
function findBoard(boards: LibraryIndex['boards'], typed: string): string | undefined {
  if (isSlug(typed) && boards[typed]) return typed;
  const candidates = possibleSlugs(typed).filter((slug) => boards[slug]);
  const slugs = Object.keys(boards).filter(isSlug);
  return (
    candidates.find((slug) => boards[slug]!.name === typed) ??
    candidates.find((slug) => sameName(shownName(boards, slug), typed)) ??
    candidates.find((slug) => sameWithoutAccents(shownName(boards, slug), typed)) ??
    // A rebuilt index has no names. The folder with the hash of this name is surely its own; the others are where it would go.
    [newSlugs(typed)[1]!, ...candidates].find((slug) => boards[slug]?.name === '') ??
    slugs.find((slug) => boards[slug]!.name === typed) ??
    slugs.find((slug) => sameName(boards[slug]!.name, typed)) ??
    slugs.find((slug) => sameWithoutAccents(boards[slug]!.name, typed))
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

export interface RemoveRefOptions {
  root: string;
  board: string;
  /** The ref, or its image: the file name, or the whole path as `readBoard` gives it. */
  target: string | Pick<Ref, 'source' | 'key'>;
  lockWaitMs?: number;
}

export interface RemovedRef {
  board: string;
  path: string;
  /** What the Sidecar said, so the ref can be saved again. */
  sidecar?: Sidecar;
  rebuilt?: string;
}

/** Puts a note on a ref the Board already has; undefined when it does not have it. Nothing else in the Sidecar changes. */
export async function noteRef(opts: {
  root: string;
  board: string;
  ref: Pick<Ref, 'source' | 'key'>;
  note: string;
  lockWaitMs?: number;
}): Promise<SavedRef | undefined> {
  const { root, board, ref, note } = opts;
  const task = async (check: () => Promise<void>): Promise<SavedRef | undefined> => {
    const { index, rebuilt } = await openIndex(root, check);
    const slug = findBoard(index.boards, board);
    const saved = slug && (await findSaved(root, index.boards, slug, ref));
    if (!saved) return undefined;
    await writeNote(root, saved, note, check);
    return { ...saved, ...(rebuilt ? { rebuilt } : {}) };
  };
  return locked(root, task, opts.lockWaitMs);
}

async function writeNote(root: string, saved: SavedRef, note: string, check: () => Promise<void>): Promise<void> {
  const sidecar = await readSidecar(root, path.dirname(saved.path), path.basename(saved.path));
  if (sidecar && sidecar.note !== note) await replaceFile(saved.sidecarPath, `${JSON.stringify({ ...sidecar, note }, null, 2)}\n`, check);
}

/**
 * Deletes a saved image, its Sidecar and its entry in the index. index.json can name any file, so an entry is not
 * enough: the file must be one `save` wrote, by its name and its Sidecar, and a regular file in the Board's own folder.
 */
export async function removeRef(opts: RemoveRefOptions): Promise<RemovedRef> {
  const { root, board, target } = opts;
  const task = async (check: () => Promise<void>): Promise<RemovedRef> => {
    // Written only once there is something to remove: a call that fails leaves the file for the next one to tell about.
    const opened = await loadIndex(root);
    const { index } = opened.loaded;
    const { boards } = index;
    const slug = findBoard(boards, board);
    if (!slug) throw new RefusedError(`There is no Board ${JSON.stringify(board)} in the Library`);
    const boardDir = assertInside(root, path.join(root, slug));
    const entry = boards[slug]!;

    const wanted = new Set<string>();
    for (const file of entry.files) {
      if (typeof target === 'string' ? file === target || path.join(boardDir, file) === target : await holds(root, boardDir, file, target)) {
        wanted.add(file);
      }
    }
    // One ref can have two entries: an image deleted by hand and saved again. The one that cannot go does not keep the other.
    const found: Removable[] = [];
    let refusal: unknown;
    for (const file of wanted) {
      try {
        found.push(await removable(root, boardDir, file));
      } catch (err) {
        refusal ??= err;
      }
    }
    const shown = shownName(boards, slug);
    const last = found.findLast((f) => f.image) ?? found[0];
    if (!last) {
      if (refusal) throw refusal;
      const what = typeof target === 'string' ? JSON.stringify(target) : 'The ref';
      throw new RefusedError(`${what} is not in the Board ${JSON.stringify(shown)}`);
    }

    const rebuilt = await repairIndex(root, opened, check);
    await check();
    // The image goes first: if it cannot, nothing has changed. If it stops later, the entry has no image, which hides it.
    for (const { file } of found) {
      await retryBusy(() => rm(path.join(boardDir, file), { force: true }));
      await retryBusy(() => rm(path.join(boardDir, `${file}.json`), { force: true }));
    }
    entry.files = entry.files.filter((file) => !found.some((f) => f.file === file));
    try {
      await writeIndex(root, index, check);
    } catch (err) {
      const why = err instanceof Error ? err.message : 'failed';
      throw new Error(`The files are deleted, but index.json still lists them, which does no harm: an entry with no image is left out (${why})`);
    }
    return {
      board: shown,
      path: path.join(boardDir, last.file),
      ...(last.sidecar ? { sidecar: last.sidecar } : {}),
      ...(rebuilt ? { rebuilt } : {}),
    };
  };
  return locked(root, task, opts.lockWaitMs);
}

async function holds(root: string, boardDir: string, file: string, ref: Pick<Ref, 'source' | 'key'>): Promise<boolean> {
  const sidecar = await readSidecar(root, boardDir, file);
  return sidecar?.ref?.source === ref.source && sidecar.ref.key === ref.key;
}

interface Removable {
  file: string;
  /** False when the image is gone already. */
  image: boolean;
  sidecar?: Sidecar;
}

/** Throws unless `save` wrote this file and it is still the one there. */
async function removable(root: string, boardDir: string, file: string): Promise<Removable> {
  const refuse = (): never => {
    throw new RefusedError(`${JSON.stringify(file)} was not written by save, so it is not removed. Delete it by hand if you do not want it`);
  };
  if (!isSavedName(file)) refuse();
  const [folder, image, sidecarFile] = await Promise.all([boardDir, path.join(boardDir, file), path.join(boardDir, `${file}.json`)].map(onDisk));
  if (folder && !folder.isDirectory()) refuse(); // a symlink would lead to the files of another Board
  if (!image && !sidecarFile) return { file, image: false };
  // lstat: a symlink is not a regular file, wherever it points.
  if ((image && !image.isFile()) || !sidecarFile?.isFile()) refuse();
  const sidecar = await readSidecar(root, boardDir, file);
  if (!isSavedFile(file, sidecar)) return refuse();
  return { file, image: image !== undefined, sidecar };
}

async function onDisk(file: string): Promise<Stats | undefined> {
  try {
    return await lstat(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

/** The image of a ref as some Board already holds it, with its Sidecar. */
export interface SavedImage {
  image: FetchedImage;
  sidecar: Sidecar;
}

/** The image type by its first bytes: neither a Sidecar nor a file name proves what a file is. */
function imageType(bytes: Uint8Array): string | undefined {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(12, bytes.byteLength)).toString('latin1');
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  if (/^RIFF.{4}WEBP$/s.test(head)) return 'image/webp';
  return undefined;
}

/**
 * Looks for the ref in every Board. A Library can come with a cloned project, so the saved image stands for the ref
 * only when it is a whole image file inside the Library, and its Sidecar names the same image URL.
 */
export async function findImage(root: string, ref: Ref): Promise<SavedImage | undefined> {
  const { boards } = (await readIndex(root)).index;
  // `save` puts the key in the file name, so only the Sidecars that can match are read.
  const key = `_${safeKey(ref.key)}`;
  for (const slug of Object.keys(boards).filter(isSlug)) {
    const boardDir = path.join(root, slug);
    for (const file of boards[slug]!.files.filter((f) => f.includes(key))) {
      const sidecar = await readSidecar(root, boardDir, file);
      if (sidecar?.ref?.source !== ref.source || sidecar.ref.key !== ref.key || sidecar.ref.imageUrl !== ref.imageUrl) continue;
      const bytes = await readImage(root, path.join(boardDir, file), sidecar.bytes);
      const mimeType = bytes && imageType(bytes);
      if (bytes && mimeType) {
        return { image: { bytes, mimeType, url: typeof sidecar.imageUrl === 'string' ? sidecar.imageUrl : ref.imageUrl }, sidecar };
      }
    }
  }
  return undefined;
}

/** The file, when it is inside the Library, within the size limit and as long as its Sidecar says. */
async function readImage(root: string, file: string, size: number): Promise<Uint8Array | undefined> {
  try {
    const info = await stat(assertInside(root, file));
    if (!info.isFile() || info.size !== size || size > DEFAULT_MAX_BYTES) return undefined;
    return new Uint8Array(await readFile(file));
  } catch {
    return undefined;
  }
}
