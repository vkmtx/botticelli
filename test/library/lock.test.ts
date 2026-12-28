import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import { withLock } from '../../src/library/lock.js';
import { listBoard, saveRef } from '../../src/library/store.js';

const WORKER = fileURLToPath(new URL('./save-worker.mjs', import.meta.url));

let tmp: string;
let root: string;
let lock: string;
const children: ChildProcess[] = [];
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-lock-')));
  root = path.join(tmp, 'refs');
  lock = path.join(root, 'index.lock');
});
afterEach(async () => {
  for (const child of children.splice(0)) child.kill();
  await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
});

const save = (key: string, over: { board?: string; lockWaitMs?: number; mimeType?: string } = {}) =>
  saveRef({
    root,
    board: over.board ?? 'b',
    ref: { source: 'pinterest', key, imageUrl: 'https://i.example/x.jpg' },
    image: { bytes: new Uint8Array([1, 2, 3]), mimeType: over.mimeType ?? 'image/jpeg', url: 'https://i.example/x.jpg' },
    ...(over.lockWaitMs === undefined ? {} : { lockWaitMs: over.lockWaitMs }),
  });

/** Leaves a lock behind, `age` milliseconds old. */
async function plantLock(content: object | string, age: number, file = lock) {
  await mkdir(root, { recursive: true });
  await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
  const at = new Date(Date.now() - age);
  await utimes(file, at, at);
}
/** The pid of a process that has ended. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const owner = (pid: number, host = hostname()) => ({ pid, host, time: new Date().toISOString(), id: 'someone' });

/** Starts the workers, lets them save at the same moment, and waits for all to end well. */
async function together(jobs: Array<[board: string, prefix: string, count: number]>) {
  const workers = jobs.map(([board, prefix, count]) => {
    const child = spawn(process.execPath, [WORKER, root, board, prefix, String(count)], { stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    let errors = '';
    child.stderr.on('data', (d) => {
      errors += d;
    });
    const ended = once(child, 'exit').then(([code]) => ({ code, errors }));
    return { child, ready: Promise.race([once(child.stdout, 'data'), ended]), ended };
  });
  await Promise.all(workers.map((w) => w.ready));
  for (const { child } of workers) child.stdin.write('go\n');
  expect(await Promise.all(workers.map((w) => w.ended))).toEqual(workers.map(() => ({ code: 0, errors: '' })));
}

async function expectAllIndexed(board: string, count: number) {
  const images = (await readdir(path.join(root, board))).filter((f) => f.endsWith('.jpg')).sort();
  expect(images).toHaveLength(count);
  const index = JSON.parse(await readFile(path.join(root, 'index.json'), 'utf8'));
  expect([...index.boards[board].files].sort()).toEqual(images);
  expect((await readdir(root)).filter((f) => f.startsWith('index'))).toEqual(['index.json']);
}

describe('two processes saving to one library', () => {
  it('every saved file is in the index', async () => {
    await together([
      ['b', 'one', 20],
      ['b', 'two', 20],
    ]);
    await expectAllIndexed('b', 40);
  }, 60_000);

  it('only one of them takes over a lock left by a process that ended', async () => {
    await plantLock(owner(deadPid()), 10_000);
    await together([
      ['b', 'one', 10],
      ['b', 'two', 10],
      ['b', 'three', 10],
    ]);
    await expectAllIndexed('b', 30);
  }, 60_000);
});

describe('the lock file', () => {
  it('makes a save wait until it is released', async () => {
    await plantLock(owner(process.pid), 0);
    let done = false;
    const saving = save('a').then(() => {
      done = true;
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(done).toBe(false);
    await rm(lock);
    await saving;
    expect(await listBoard(root, 'b')).toHaveLength(1);
  });

  it('gives up with an error that says who holds it and what to do, and writes nothing', async () => {
    await plantLock(owner(process.pid), 0);
    await expect(save('a', { lockWaitMs: 100 })).rejects.toThrow(
      `Another process (pid ${process.pid} on ${hostname()}) is saving to this Library. Try again; if no other botticelli is running, delete ${lock}`
    );
    expect(await readdir(root)).toEqual(['index.lock']);
  });

  it.each([
    ['a process that ended', () => owner(deadPid()), 10_000],
    ['another machine, over a minute ago', () => owner(1, 'elsewhere'), 61_000],
    ['a pid now used by another process, over a minute ago', () => owner(process.pid), 61_000],
    ['a save cut off while writing it', () => '', 61_000],
  ])('is taken over when left by %s', async (_who, content, age) => {
    await plantLock(content(), age);
    await save('a', { lockWaitMs: 100 });
    expect((await readdir(root)).sort()).toEqual(['b', 'index.json']);
  });

  it('is taken over when the process taking it over ended too', async () => {
    await plantLock(owner(deadPid()), 10_000);
    await plantLock({ ...owner(deadPid()), id: 'second' }, 10_000, `${lock}.2`);
    await save('a', { lockWaitMs: 100 });
    expect((await readdir(root)).sort()).toEqual(['b', 'index.json']);
  });

  it.each([
    ['another machine', () => owner(1, 'elsewhere')],
    ['nobody it can name', () => 'not json'],
  ])('is respected while fresh when held by %s', async (_who, content) => {
    await plantLock(content(), 5_000);
    await expect(save('a', { lockWaitMs: 100 })).rejects.toThrow(/is saving to this Library/);
  });

  it('is held by one at a time, also when many find the same old lock', async () => {
    for (let round = 0; round < 15; round++) {
      await plantLock(owner(1, 'elsewhere'), 61_000);
      await plantLock({ ...owner(1, 'elsewhere'), id: 'second' }, 61_000, `${lock}.2`);
      let inside = 0;
      let most = 0;
      let runs = 0;
      const task = async () => {
        most = Math.max(most, ++inside);
        await new Promise((r) => setTimeout(r, 1));
        inside--;
        runs++;
      };
      await Promise.all(Array.from({ length: 8 }, () => withLock(root, task)));
      expect([most, runs]).toEqual([1, 8]);
      expect(await readdir(root)).toEqual([]);
    }
  }, 60_000);

  it('tells a holder that was too slow that another process took over', async () => {
    await withLock(root, async (check) => {
      await check();
      const old = new Date(Date.now() - 61_000);
      await utimes(lock, old, old);
      await withLock(root, async (checkOther) => {
        await expect(check()).rejects.toThrow(/took over/);
        await checkOther();
      });
      await expect(check()).rejects.toThrow(/took over/);
    });
    expect(await readdir(root)).toEqual([]);
  });

  it('is released when a save fails', async () => {
    await mkdir(root);
    await writeFile(path.join(root, 'b'), 'a file where the Board folder goes');
    await expect(save('a')).rejects.toThrow(/EEXIST/);
    expect(await readdir(root)).toEqual(['b']);
  });

  it('is never read or written through a symlink out of the library', async () => {
    const outside = path.join(tmp, 'outside');
    await writeFile(outside, JSON.stringify(owner(deadPid())));
    await mkdir(root);
    await symlink(outside, lock);
    await expect(save('a', { lockWaitMs: 100 })).rejects.toThrow(RefusedError);
    await rm(lock);
    await symlink(path.join(tmp, 'nowhere'), lock);
    await expect(save('a', { lockWaitMs: 100 })).rejects.toThrow(RefusedError);
    expect((await readdir(tmp)).sort()).toEqual(['outside', 'refs']);
  });
});
