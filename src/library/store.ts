import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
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

async function readIndex(root: string): Promise<LibraryIndex> {
  let text: string;
  try {
    text = await readFile(indexPath(root), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, boards: {} };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${indexPath(root)} is not valid JSON; fix or delete it before saving more refs`);
  }
  const boards = (parsed as Partial<LibraryIndex> | null)?.boards;
  if (!boards || typeof boards !== 'object') {
    throw new Error(`${indexPath(root)} has an unexpected shape; fix or delete it before saving more refs`);
  }
  return { version: 1, boards };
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

async function readSidecar(boardDir: string, file: string): Promise<Sidecar | undefined> {
  try {
    return JSON.parse(await readFile(path.join(boardDir, `${file}.json`), 'utf8')) as Sidecar;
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

/** Creates a file that must not exist yet; false when the name is taken. */
async function createExclusive(file: string, data: Uint8Array | string): Promise<boolean> {
  let handle;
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
    const entry = (index.boards[slug] ??= { name: board, files: [] });

    for (const file of entry.files) {
      const sidecar = await readSidecar(boardDir, file);
      if (sidecar?.ref.source === ref.source && sidecar.ref.key === ref.key) {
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

    let file = '';
    for (let n = 1; ; n++) {
      file = `${base}${n === 1 ? '' : `-${n}`}.${ext}`;
      const sidecarTaken = await readFile(path.join(boardDir, `${file}.json`)).then(
        () => true,
        () => false
      );
      if (sidecarTaken) continue;
      if (await createExclusive(path.join(boardDir, file), image.bytes)) break;
    }

    const filePath = path.join(boardDir, file);
    const sidecarPath = `${filePath}.json`;
    const sidecar: Sidecar = {
      ref,
      file,
      mimeType: image.mimeType,
      bytes: image.bytes.byteLength,
      savedAt: new Date().toISOString(),
      ...(extra?.palette ? { palette: extra.palette } : {}),
      ...(extra?.dhash ? { dhash: extra.dhash } : {}),
      imageUrl: image.url,
    };
    try {
      await writeFile(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`);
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

/** Sidecars of a board, in index order. A missing board is empty. */
export async function listBoard(root: string, board: string): Promise<Sidecar[]> {
  const slug = boardSlug(board);
  const boardDir = path.join(root, slug);
  assertInside(root, boardDir);
  const entry = (await readIndex(root)).boards[slug];
  if (!entry) return [];
  const sidecars: Sidecar[] = [];
  for (const file of entry.files) {
    const sidecar = await readSidecar(boardDir, file);
    if (sidecar) sidecars.push(sidecar);
  }
  return sidecars;
}

/** Every board in the library, as recorded in index.json. */
export async function listBoards(root: string): Promise<BoardEntry[]> {
  const { boards } = await readIndex(root);
  return Object.entries(boards).map(([slug, { name, files }]) => ({ slug, name, files: [...files] }));
}
