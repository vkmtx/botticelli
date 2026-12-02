import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDiskCache } from '../../src/cache/disk.js';

let dir: string;
let clock: number;
const now = () => clock;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'botticelli-cache-'));
  clock = 1_000_000;
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const entryPath = (ns: string, key: string, ext: string) =>
  path.join(dir, ns, `${createHash('sha256').update(ns + key).digest('hex')}.${ext}`);

async function filesIn(ns: string): Promise<string[]> {
  return (await readdir(path.join(dir, ns)).catch(() => [] as string[])).sort();
}

describe('json entries', () => {
  it('round-trips a value stored under sha256(ns + key)', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setJson('search', 'q=chair', { refs: [1, 2, 3] }, 60_000);
    expect(await cache.getJson('search', 'q=chair')).toEqual({ refs: [1, 2, 3] });
    expect(await filesIn('search')).toEqual([path.basename(entryPath('search', 'q=chair', 'json'))]);
  });

  it('misses on an unknown key or another namespace', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setJson('a', 'k', 1, 1000);
    expect(await cache.getJson('a', 'other')).toBeUndefined();
    expect(await cache.getJson('b', 'k')).toBeUndefined();
  });

  it('serves an entry until its TTL passes, then misses and deletes it', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setJson('ns', 'k', 'v', 10_000);
    clock += 9_999;
    expect(await cache.getJson('ns', 'k')).toBe('v');
    clock += 1;
    expect(await cache.getJson('ns', 'k')).toBeUndefined();
    expect(await filesIn('ns')).toEqual([]);
  });

  it('treats a corrupt entry as a miss', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setJson('ns', 'k', 'v', 10_000);
    await writeFile(entryPath('ns', 'k', 'json'), '{"expiresAt": 99999999999, "val');
    expect(await cache.getJson('ns', 'k')).toBeUndefined();
    await writeFile(entryPath('ns', 'k', 'json'), '"just a string"');
    expect(await cache.getJson('ns', 'k')).toBeUndefined();
  });

  it('an entry survives a new cache instance on the same dir', async () => {
    await createDiskCache({ dir, now }).setJson('ns', 'k', { a: 1 }, 10_000);
    expect(await createDiskCache({ dir, now }).getJson('ns', 'k')).toEqual({ a: 1 });
  });
});

describe('byte entries', () => {
  it('round-trips bytes', async () => {
    const cache = createDiskCache({ dir, now });
    const bytes = new Uint8Array([0, 255, 1, 2, 3]);
    await cache.setBytes('img', 'https://i.example/a.jpg', bytes, 60_000);
    expect(await cache.getBytes('img', 'https://i.example/a.jpg')).toEqual(bytes);
    expect(await cache.getBytes('img', 'nope')).toBeUndefined();
  });

  it('expires with the TTL', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setBytes('img', 'k', new Uint8Array([1]), 1000);
    clock += 1000;
    expect(await cache.getBytes('img', 'k')).toBeUndefined();
    expect(await filesIn('img')).toEqual([]);
  });

  it('never expires without a TTL', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setBytes('img', 'k', new Uint8Array([1, 2]));
    clock += 10 * 365 * 24 * 3600 * 1000;
    expect(await cache.getBytes('img', 'k')).toEqual(new Uint8Array([1, 2]));
  });

  it('treats a truncated entry as a miss', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setBytes('img', 'k', new Uint8Array([1, 2]), 1000);
    await writeFile(entryPath('img', 'k', 'bin'), new Uint8Array([1, 2, 3]));
    expect(await cache.getBytes('img', 'k')).toBeUndefined();
  });
});

describe('prune', () => {
  async function totalSize(ns: string): Promise<number> {
    let total = 0;
    for (const f of await filesIn(ns)) total += (await stat(path.join(dir, ns, f))).size;
    return total;
  }

  it('removes the oldest entries by mtime until the total fits maxBytes', async () => {
    const big = new Uint8Array(1000);
    const cache = createDiskCache({ dir, now, maxBytes: 2_500 });
    // Fill past the cap without letting the automatic prune run in between.
    const loose = createDiskCache({ dir, now, maxBytes: 10_000_000 });
    for (const k of ['oldest', 'old', 'new', 'newest']) await loose.setBytes('img', k, big, 60_000);
    const base = Date.now() / 1000;
    const ages: Record<string, number> = { oldest: 400, old: 300, new: 200, newest: 100 };
    for (const [k, age] of Object.entries(ages)) {
      await utimes(entryPath('img', k, 'bin'), base - age, base - age);
    }
    await cache.prune();
    expect(await totalSize('img')).toBeLessThanOrEqual(2_500);
    expect(await cache.getBytes('img', 'oldest')).toBeUndefined();
    expect(await cache.getBytes('img', 'old')).toBeUndefined();
    expect(await cache.getBytes('img', 'new')).toBeDefined();
    expect(await cache.getBytes('img', 'newest')).toBeDefined();
  });

  it('counts every namespace together', async () => {
    const big = new Uint8Array(1000);
    const loose = createDiskCache({ dir, now, maxBytes: 10_000_000 });
    await loose.setBytes('a', 'k', big, 60_000);
    await loose.setBytes('b', 'k', big, 60_000);
    const base = Date.now() / 1000;
    await utimes(entryPath('a', 'k', 'bin'), base - 100, base - 100);
    await createDiskCache({ dir, now, maxBytes: 1_500 }).prune();
    expect(await filesIn('a')).toEqual([]);
    expect(await filesIn('b')).toHaveLength(1);
  });

  it('does nothing when already under the cap, or when the dir does not exist', async () => {
    const cache = createDiskCache({ dir, now, maxBytes: 1_000_000 });
    await cache.setBytes('a', 'k', new Uint8Array(10), 1000);
    await cache.prune();
    expect(await filesIn('a')).toHaveLength(1);
    await createDiskCache({ dir: path.join(dir, 'missing'), now }).prune();
  });

  it('runs after a set, but at most once per minute', async () => {
    const cache = createDiskCache({ dir, now, maxBytes: 1_500 });
    const old = Date.now() / 1000 - 1000;
    // Prune right after the first set (t=0): the only entry is under the cap.
    await cache.setBytes('img', 'a', new Uint8Array(1000), 600_000);
    await utimes(entryPath('img', 'a', 'bin'), old, old);
    // Within the minute: over the cap, but no prune runs.
    clock += 59_000;
    await cache.setBytes('img', 'b', new Uint8Array(1000), 600_000);
    expect(await filesIn('img')).toHaveLength(2);
    // A minute after the first prune: the next set prunes the oldest.
    clock += 1_000;
    await cache.setBytes('img', 'c', new Uint8Array(100), 600_000);
    expect(await cache.getBytes('img', 'a')).toBeUndefined();
    expect(await cache.getBytes('img', 'b')).toBeDefined();
    expect(await cache.getBytes('img', 'c')).toBeDefined();
  });
});

describe('minor hardening', () => {
  it('a non-finite TTL does not store a broken entry', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setJson('ns', 'forever', 'v', Number.POSITIVE_INFINITY);
    clock += 10 * 365 * 24 * 3600 * 1000;
    expect(await cache.getJson('ns', 'forever')).toBe('v');
    await cache.setJson('ns', 'never', 'v', Number.NEGATIVE_INFINITY);
    expect(await cache.getJson('ns', 'never')).toBeUndefined();
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await cache.setJson('ns', 'nan', 'v', Number.NaN);
    expect(await cache.getJson('ns', 'nan')).toBeUndefined();
  });

  it('prune removes orphaned temp files but leaves fresh ones', async () => {
    const cache = createDiskCache({ dir, now });
    await cache.setBytes('ns', 'k', new Uint8Array(1), 1000);
    const orphan = path.join(dir, 'ns', 'abc.json.deadbeef.tmp');
    const fresh = path.join(dir, 'ns', 'def.json.cafebabe.tmp');
    await writeFile(orphan, 'x');
    await writeFile(fresh, 'x');
    const old = Date.now() / 1000 - 3600;
    await utimes(orphan, old, old);
    await cache.prune();
    expect(await filesIn('ns')).toContain(path.basename(fresh));
    expect(await filesIn('ns')).not.toContain(path.basename(orphan));
  });

  it.skipIf(process.platform === 'win32')('entries are private to the user', async () => {
    const cache = createDiskCache({ dir: path.join(dir, 'private'), now });
    await cache.setJson('ns', 'k', 1, 1000);
    const nsDir = path.join(dir, 'private', 'ns');
    expect((await stat(nsDir)).mode & 0o077).toBe(0);
    const [file] = await readdir(nsDir);
    expect((await stat(path.join(nsDir, file!))).mode & 0o077).toBe(0);
  });
});

describe('failure tolerance', () => {
  it('acts as a miss and logs to stderr instead of throwing on I/O errors', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    // The cache dir is a file, so every directory operation under it fails.
    const blocker = path.join(dir, 'blocker');
    await writeFile(blocker, 'not a dir');
    const cache = createDiskCache({ dir: blocker, now });
    await expect(cache.setJson('ns', 'k', 1, 1000)).resolves.toBeUndefined();
    await expect(cache.setBytes('ns', 'k', new Uint8Array(1), 1000)).resolves.toBeUndefined();
    await expect(cache.getJson('ns', 'k')).resolves.toBeUndefined();
    await expect(cache.getBytes('ns', 'k')).resolves.toBeUndefined();
    await expect(cache.prune()).resolves.toBeUndefined();
    expect(stderr).toHaveBeenCalled();
  });

  it('a plain miss is silent', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const cache = createDiskCache({ dir, now });
    expect(await cache.getJson('ns', 'k')).toBeUndefined();
    expect(stderr).not.toHaveBeenCalled();
  });

  it('refuses a namespace that could leave the cache dir', async () => {
    const cache = createDiskCache({ dir, now });
    await expect(cache.setJson('../escape', 'k', 1, 1000)).rejects.toThrow();
    await expect(cache.getJson('a/b', 'k')).rejects.toThrow();
  });
});

describe('default dir', () => {
  it('uses BOTTICELLI_CACHE_DIR when no dir is given', async () => {
    vi.stubEnv('BOTTICELLI_CACHE_DIR', dir);
    const cache = createDiskCache({ now });
    await cache.setJson('ns', 'k', 1, 1000);
    expect(await filesIn('ns')).toHaveLength(1);
  });

  it('falls back to ~/.cache/botticelli', async () => {
    vi.stubEnv('BOTTICELLI_CACHE_DIR', '');
    vi.stubEnv('HOME', dir);
    vi.stubEnv('USERPROFILE', dir);
    const cache = createDiskCache({ now });
    await cache.setJson('ns', 'k', 1, 1000);
    const entries = await readdir(path.join(dir, '.cache', 'botticelli', 'ns'));
    expect(entries).toHaveLength(1);
  });
});
