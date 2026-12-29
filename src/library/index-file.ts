import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createExclusive, replaceFile, retryBusy } from './files.js';
import { isLocked } from './lock.js';
import { assertInside, isSlug } from './paths.js';
import type { Sidecar } from './store.js';

// index.json lists the Boards and their files. When it is missing or broken, the same list is made from the
// Sidecars on disk: in memory for whoever only reads, and written back by the next save or remove.

export interface LibraryIndex {
  version: 1;
  /** `name` is '' when nobody knows it: a Sidecar does not hold the name of its Board. */
  boards: Record<string, { name: string; files: string[] }>;
}

export interface LoadedIndex {
  index: LibraryIndex;
  /** Set when the list came from the Sidecars: a sentence for the user. */
  rebuilt?: string;
}

const NAME = 'index.json';
const indexPath = (root: string) => path.join(root, NAME);

/** A name only `save` gives: number, key, one of the types it writes. */
const SAVED_NAME = /^(\d{2,9})_[A-Za-z0-9_-]+\.(?:jpg|png|gif|webp|mp4)$/;

export const isSavedName = (file: string): boolean => SAVED_NAME.test(file);

const filled = (value: unknown): boolean => typeof value === 'string' && value !== '';

/** True when the name and the Sidecar both say that `save` wrote this file. */
export function isSavedFile(file: string, sidecar: Sidecar | undefined): sidecar is Sidecar {
  const ref = sidecar?.ref;
  return isSavedName(file) && sidecar?.file === file && filled(ref?.source) && filled(ref?.key) && filled(ref?.imageUrl);
}

/** What index.json says; `broken` when it is there and is not an index. Refuses one that is a symlink out of the Library: a cloned project can ship it. */
async function parseIndex(root: string): Promise<LibraryIndex | 'missing' | 'broken'> {
  assertInside(root, indexPath(root));
  let text: string;
  try {
    text = await retryBusy(() => readFile(indexPath(root), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw err;
  }
  try {
    // Some editors put a byte order mark first, which JSON.parse refuses.
    const boards = (JSON.parse(text.replace(/^\uFEFF/, '')) as Partial<LibraryIndex> | null)?.boards;
    if (!boards || typeof boards !== 'object' || Array.isArray(boards)) return 'broken';
    return { version: 1, boards: cleanBoards(boards) };
  } catch {
    return 'broken';
  }
}

/** Reads the index and writes nothing. */
export async function readIndex(root: string): Promise<LoadedIndex> {
  const { loaded, state } = await loadIndex(root);
  if (state !== 'missing') return loaded;
  // Whoever only reads takes no lock, so this may be the middle of the first save: its image is there and index.json
  // comes a moment later. The wait is short, because a lock can also be left over.
  for (let tries = 0; tries < 20; tries++) {
    const saving = await isLocked(root);
    const now = await parseIndex(root);
    if (typeof now === 'object') return { index: now };
    if (!saving) break;
    await sleep(10);
  }
  return loaded;
}

interface Loaded {
  loaded: LoadedIndex;
  state: 'ok' | 'missing' | 'broken';
}

/** The index, with nothing written yet: `repairIndex` does that when it was not `ok`. */
export async function loadIndex(root: string): Promise<Loaded> {
  const found = await parseIndex(root);
  if (typeof found === 'object') return { loaded: { index: found }, state: 'ok' };
  const index = await indexFromSidecars(root);
  // A Library with nothing saved has no index yet, and that is not worth a word.
  if (found === 'missing' && Object.keys(index.boards).length === 0) return { loaded: { index }, state: 'ok' };
  const rebuilt = `${NAME} is ${found}, so this comes from the Sidecars on disk. The next save or remove writes a new one`;
  return { loaded: { index, rebuilt }, state: found };
}

/** The same for whoever holds the lock: a rebuilt index is written at once. */
export async function openIndex(root: string, check: () => Promise<void>): Promise<LoadedIndex> {
  const found = await loadIndex(root);
  const rebuilt = await repairIndex(root, found, check);
  return { index: found.loaded.index, ...(rebuilt ? { rebuilt } : {}) };
}

/** Writes a rebuilt index, with a broken file kept beside it first. Returns what was done, for the user. */
export async function repairIndex(root: string, { loaded, state }: Loaded, check: () => Promise<void>): Promise<string | undefined> {
  if (state === 'ok') return undefined;
  const kept = state === 'broken' ? await keepBroken(root) : undefined;
  await writeIndex(root, loaded.index, check);
  return `${NAME} was ${state} and was rebuilt from the Sidecars on disk${kept ? `. The broken file is kept as ${kept}` : ''}`;
}

async function keepBroken(root: string): Promise<string> {
  const bytes = await retryBusy(() => readFile(indexPath(root)));
  const time = new Date().toISOString().replace(/[:.]/g, '-');
  for (let n = 1; ; n++) {
    const name = `${NAME}.broken-${time}${n === 1 ? '' : `-${n}`}`;
    if (await createExclusive(assertInside(root, path.join(root, name)), bytes)) return name;
  }
}

export async function writeIndex(root: string, index: LibraryIndex, check: () => Promise<void>): Promise<void> {
  await replaceFile(indexPath(root), `${JSON.stringify(index, null, 2)}\n`, check);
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

/** Every Board folder with the saved files in it, by file number. A folder that is a symlink is not followed. */
async function indexFromSidecars(root: string): Promise<LibraryIndex> {
  const boards: LibraryIndex['boards'] = Object.create(null);
  for (const folder of await list(root)) {
    if (!folder.isDirectory() || !isSlug(folder.name)) continue;
    const boardDir = path.join(root, folder.name);
    const files: string[] = [];
    // One folder that cannot be read does not hide the rest.
    for (const { name } of await list(boardDir).catch(() => [])) {
      if (!isSavedName(name)) continue;
      if (isSavedFile(name, await readSidecar(root, boardDir, name)) && (await isLibraryFile(root, path.join(boardDir, name)))) files.push(name);
    }
    const number = (file: string) => Number(SAVED_NAME.exec(file)![1]);
    if (files.length > 0) boards[folder.name] = { name: '', files: files.sort((a, b) => number(a) - number(b)) };
  }
  return { version: 1, boards };
}

/** What is in a folder, by name; nothing when there is no such folder. */
async function list(folder: string): Promise<Dirent[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  });
  return entries.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/**
 * index.json is plain data a user or another tool may edit, so a listed file name is never
 * trusted: it must be a bare name, and its sidecar must resolve (symlinks included) inside
 * the Library. Anything else is skipped.
 */
export async function readSidecar(root: string, boardDir: string, file: string): Promise<Sidecar | undefined> {
  if (!file || file === '.' || file === '..' || file !== path.basename(file) || file.includes('\\')) return undefined;
  if (/\p{Surrogate}/u.test(file)) return undefined; // half a character: no URL can hold it
  try {
    const sidecarPath = assertInside(root, path.join(boardDir, `${file}.json`));
    return JSON.parse(await readFile(sidecarPath, 'utf8')) as Sidecar;
  } catch {
    return undefined;
  }
}

/** True for a file whose real place, symlinks followed, is inside the Library. */
export async function isLibraryFile(root: string, file: string): Promise<boolean> {
  try {
    return (await stat(assertInside(root, file))).isFile();
  } catch {
    return false;
  }
}
