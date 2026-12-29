import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, type Stats } from 'node:fs';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';

const MAX_SLUG = 60;
/** Longest Board name a tool takes. */
export const MAX_BOARD_NAME = 120;

/** The Library folder: `<cwd>/refs` unless configured, always absolute. */
export function libraryRoot(opts: { cwd: string; configured?: string }): string {
  return path.resolve(opts.cwd, opts.configured ?? 'refs');
}

/** Names Windows keeps for devices, in any folder. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/;
/** Letters, digits and symbols outside ASCII: what still stands here after the accents are off is lost from the slug. */
const LOST = /[^\p{ASCII}\p{M}\p{P}\p{Z}\p{C}]/u;

function checkLength(name: string): void {
  // Checked first: everything done with a name is work that grows with its length.
  if (name.length > MAX_BOARD_NAME) {
    throw new RefusedError(`Board name has ${name.length} characters; the most is ${MAX_BOARD_NAME}`);
  }
}

const dashed = (text: string) =>
  text
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');

/** What makes two typed names the same Board: case, spacing, dashes and Unicode encoding do not count. */
function foldName(name: string): string {
  return name.normalize('NFC').toLowerCase().normalize('NFC').replace(/[\s\p{Pd}]+/gu, '-').replace(/^-|-$/g, '');
}

export function sameName(a: string, b: string): boolean {
  return a.length <= MAX_BOARD_NAME && b.length <= MAX_BOARD_NAME && foldName(a) === foldName(b);
}

const noAccents = (folded: string) => folded.normalize('NFKD').toLowerCase().replace(/\p{M}+/gu, '');

/** True when `typed` has no accents and is `name` with its accents off: `acao` for `Ação`, never the other way round. */
export function sameWithoutAccents(name: string, typed: string): boolean {
  if (name.length > MAX_BOARD_NAME || typed.length > MAX_BOARD_NAME) return false;
  const folded = foldName(typed);
  return /^\p{ASCII}+$/u.test(folded) && noAccents(foldName(name)) === folded;
}

/** The slug of a name, and the same with a hash of the name in it. The hash is on disk in folder names: never change it. */
function slugs(name: string): { plain: string; hashed: string; lossy: boolean } {
  checkLength(name);
  const folded = foldName(name);
  const base = noAccents(folded);
  const clean = base.replace(/[^a-z0-9_]+/g, '-');
  const plain = dashed(clean);
  const lost = LOST.test(base);
  if (!plain && !lost) throw new RefusedError(`Board name ${JSON.stringify(name)} leaves nothing usable for a folder name`);
  // JSON escapes half a character, which UTF-8 would turn into the same bytes as any other half.
  const hash = createHash('sha256').update(JSON.stringify(folded)).digest('hex').slice(0, 8);
  const head = (plain || 'board').slice(0, MAX_SLUG - hash.length - 1).replace(/-+$/, '');
  const cut = clean.replace(/^-|-$/g, '').length > MAX_SLUG;
  return { plain, hashed: `${head}-${hash}`, lossy: lost || cut || DEVICE.test(plain) };
}

/**
 * Folder-safe name of a Board: accents off, lowercase, `[a-z0-9-_]` only, at most 60 characters. A name
 * that loses more than accents and punctuation, or that Windows keeps for a device, gets a hash of itself.
 */
export function boardSlug(name: string): string {
  const { plain, hashed, lossy } = slugs(name);
  return lossy ? hashed : plain;
}

/** The folders a new Board of this name may take, in order: its slug, then one of its own for when another name has that. */
export function newSlugs(name: string): string[] {
  return [boardSlug(name), slugs(name).hashed];
}

/** Every folder a Board of this name can have, the one 0.5.0 and earlier gave it included. */
export function possibleSlugs(name: string): string[] {
  const now = newSlugs(name);
  return [...now, dashed(name.normalize('NFKC').toLowerCase())];
}

/** True for a key that can be a Board's folder. Keys of index.json come from a file, so the length is checked first. */
export function isSlug(key: string): boolean {
  return key.length <= MAX_SLUG && /^[a-z0-9_-]+$/.test(key) && !key.startsWith('-') && !key.endsWith('-');
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function onDisk(p: string): Stats | undefined {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
}

/** realpath of the nearest existing ancestor, with the missing remainder appended back. */
function realWithRemainder(p: string): string {
  const rest: string[] = [];
  let current = p;
  let again = 0;
  for (;;) {
    try {
      return path.join(realpathSync(current), ...rest);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
      // A dangling symlink exists on disk but cannot be resolved: never trust where it points.
      const found = onDisk(current);
      // Not a symlink: another process made it since the line above. Look again.
      if (found && !found.isSymbolicLink() && again++ < 10) continue;
      if (found) throw new RefusedError(`Path ${p} goes through a broken symlink`);
      const parent = path.dirname(current);
      if (parent === current) throw err;
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Throws RefusedError unless `target` stays inside `root`, both lexically (`..`, absolute
 * paths) and after resolving symlinks of the nearest existing ancestor. Returns the
 * resolved absolute target.
 */
export function assertInside(root: string, target: string): string {
  const absRoot = path.resolve(root);
  const absTarget = path.resolve(target);
  const refuse = (): never => {
    throw new RefusedError(`Path ${target} is outside the library (${root})`);
  };
  if (!isInside(absRoot, absTarget)) refuse();
  if (!isInside(realWithRemainder(absRoot), realWithRemainder(absTarget))) refuse();
  return absTarget;
}
