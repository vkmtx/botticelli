import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createExclusive, isBusy, retryBusy } from './files.js';
import { assertInside } from './paths.js';

// index.lock says that a process is changing the Library. It is held for one save, after the download, so
// milliseconds. A process that ends while it holds the lock leaves it behind.
//
// Taking over a lock by deleting it is not safe: two processes can both find it old, and the slower one
// deletes the lock the faster one just made. So nothing is deleted. The next process creates the next name
// (index.lock.2, then .3), which only one can do, and then checks that the old lock is still the one it saw.
// Whoever holds the highest one removes the ones below it when it is done.

const DEFAULT_WAIT_MS = 10_000;
/** Older than this, a lock is left over, whoever made it. A save holds it for far less. */
const STALE_MS = 60_000;
/** A pid that is not running counts only after this: a container can share the host name and not the pids. */
const DEAD_MS = 2_000;
/** A lock is one short line of JSON; no more than this is read of a file that says it is one. */
const MAX_LOCK_BYTES = 1024;

interface Seen {
  /** Tells this lock from a later one with the same name. */
  id: string;
  text: string;
  age: number;
}

/** What sits on the name; undefined when nothing does. */
async function look(file: string): Promise<Seen | undefined> {
  try {
    const info = await lstat(file);
    const text = info.isDirectory() ? '' : await head(file);
    return { id: text || `mtime ${info.mtimeMs}`, text, age: Date.now() - info.mtimeMs };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    if (isBusy(err)) return { id: 'busy', text: '', age: 0 };
    throw err;
  }
}

async function head(file: string): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAX_LOCK_BYTES), 0, MAX_LOCK_BYTES, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The file may come with a cloned project, so nothing in it is taken as it is. */
function ownerOf(text: string): { pid: number; host: string } | undefined {
  try {
    const { pid, host } = JSON.parse(text) as { pid?: unknown; host?: unknown };
    if (!Number.isSafeInteger(pid) || (pid as number) <= 0) return undefined;
    if (typeof host !== 'string' || !/^[\w.-]{1,255}$/.test(host)) return undefined;
    return { pid: pid as number, host };
  } catch {
    return undefined;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 only asks
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function isStale({ text, age }: Seen): boolean {
  if (age > STALE_MS) return true;
  const owner = ownerOf(text);
  return owner !== undefined && owner.host === hostname() && age > DEAD_MS && !isRunning(owner.pid);
}

/** Removes the lock only while it is still that one. A lock that cannot be removed is left to become stale. */
async function removeLock(file: string, id: string): Promise<void> {
  try {
    if ((await look(file))?.id === id) await retryBusy(() => rm(file, { force: true }));
  } catch {
    // The save itself is done: failing it here would be wrong.
  }
}

interface Held {
  /** Throws when another process took this lock over, because this one was too slow. */
  check: () => Promise<void>;
  release: () => Promise<void>;
}

/** One try: the lock, or what is in the way of it. */
async function tryLock(root: string): Promise<Held | { busy: string }> {
  const name = (n: number) => assertInside(root, path.join(root, n === 1 ? 'index.lock' : `index.lock.${n}`));
  const id = `${JSON.stringify({ pid: process.pid, host: hostname(), time: new Date().toISOString(), id: randomBytes(8).toString('hex') })}\n`;

  const old: { file: string; id: string }[] = [];
  let n = 1;
  for (; ; n++) {
    const seen = await look(name(n));
    if (!seen) break;
    if (!isStale(seen)) return { busy: seen.text };
    old.push({ file: name(n), id: seen.id });
  }

  const [file, next] = [name(n), name(n + 1)];
  try {
    if (!(await createExclusive(file, id))) return { busy: '' };
  } catch (err) {
    if (isBusy(err)) return { busy: '' };
    throw err;
  }
  try {
    // The old locks must be the ones judged above, and nobody may be one step ahead.
    const same = await Promise.all(old.map(async (o) => (await look(o.file))?.id === o.id));
    const ahead = await look(next);
    if (same.includes(false) || (ahead && !isStale(ahead))) {
      await removeLock(file, id);
      return { busy: ahead?.text ?? '' };
    }
    if (ahead) await removeLock(next, ahead.id);
  } catch (err) {
    await removeLock(file, id);
    throw err;
  }

  return {
    check: async () => {
      // A process that was one step behind may hold the next name for an instant before it backs off.
      for (let tries = 0; tries < 20; tries++) {
        if ((await look(file))?.id !== id) break;
        if (!(await look(next))) return;
        await sleep(25);
      }
      throw new Error('This save took so long that another process took over the Library. It was undone; try again');
    },
    release: async () => {
      // Lowest first: while this name exists, nobody can take one that was just freed.
      for (const o of old) await removeLock(o.file, o.id);
      await removeLock(file, id);
    },
  };
}

/** True while the first lock is there, held or left over. For whoever only reads. */
export async function isLocked(root: string): Promise<boolean> {
  return (await look(assertInside(root, path.join(root, 'index.lock')))) !== undefined;
}

/** Runs the task while no other process changes the Library. `check` says whether that still holds. */
export async function withLock<T>(
  root: string,
  task: (check: () => Promise<void>) => Promise<T>,
  waitMs = DEFAULT_WAIT_MS
): Promise<T> {
  const file = assertInside(root, path.join(root, 'index.lock'));
  await mkdir(root, { recursive: true });
  const deadline = Date.now() + waitMs;
  for (;;) {
    const lock = await tryLock(root);
    if (!('busy' in lock)) {
      try {
        return await task(lock.check);
      } finally {
        await lock.release();
      }
    }
    if (Date.now() >= deadline) {
      const owner = ownerOf(lock.busy);
      throw new Error(
        `Another process ${owner ? `(pid ${owner.pid} on ${owner.host}) ` : ''}is saving to this Library. ` +
          `Try again; if no other botticelli is running, delete ${file}`
      );
    }
    await sleep(10 + Math.random() * 30); // not in step with the others that wait
  }
}
