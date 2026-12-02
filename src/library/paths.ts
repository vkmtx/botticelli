import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';

const MAX_SLUG = 60;

/** The Library folder: `<cwd>/refs` unless configured, always absolute. */
export function libraryRoot(opts: { cwd: string; configured?: string }): string {
  return path.resolve(opts.cwd, opts.configured ?? 'refs');
}

/** Folder-safe name of a Board: NFKC, lowercase, `[a-z0-9-_]` only, at most 60 characters. */
export function boardSlug(name: string): string {
  const slug = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
  if (!slug) throw new RefusedError(`Board name ${JSON.stringify(name)} leaves nothing usable for a folder name`);
  return slug;
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** realpath of the nearest existing ancestor, with the missing remainder appended back. */
function realWithRemainder(p: string): string {
  const rest: string[] = [];
  let current = p;
  for (;;) {
    try {
      return path.join(realpathSync(current), ...rest);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
      // A dangling symlink exists on disk but cannot be resolved: never trust where it points.
      try {
        lstatSync(current);
        throw new RefusedError(`Path ${p} goes through a broken symlink`);
      } catch (inner) {
        if (inner instanceof RefusedError) throw inner;
      }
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
