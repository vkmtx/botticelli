import { randomBytes } from 'node:crypto';
import { type FileHandle, lstat, open, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Windows refuses to touch a file another process has open, or is deleting, for a moment. Elsewhere these
 * codes mean the permissions are wrong, and waiting does not help.
 */
export const isBusy = (err: unknown): boolean =>
  process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '');

/** Runs it again, for up to a second, while the file is busy. */
export async function retryBusy<T>(task: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await task();
    } catch (err) {
      if (!isBusy(err) || tries === 20) throw err;
      await sleep(50);
    }
  }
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
 * seen as taken (#29), so the name is checked with lstat first. A write that fails leaves no file.
 */
export async function createExclusive(file: string, data: Uint8Array | string): Promise<boolean> {
  if (await nameTaken(file)) return false;
  let handle: FileHandle;
  try {
    handle = await open(file, 'wx');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
  try {
    try {
      await handle.writeFile(data);
    } finally {
      await handle.close();
    }
  } catch (err) {
    await rm(file, { force: true });
    throw err;
  }
  return true;
}

/** Writes beside the target and renames over it, so a reader sees the old file or the new one. `check` runs just before that. */
export async function replaceFile(target: string, data: string, check: () => Promise<void>): Promise<void> {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, data, { flag: 'wx' });
    await check();
    await retryBusy(() => rename(tmp, target));
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}
