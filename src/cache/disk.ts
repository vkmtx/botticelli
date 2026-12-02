import { createHash, randomBytes } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { RefusedError } from '../core/errors.js';

export interface DiskCacheOptions {
  /** Defaults to `BOTTICELLI_CACHE_DIR`, then `~/.cache/botticelli`. */
  dir?: string;
  /** Clock in ms, injectable for tests. */
  now?: () => number;
  /** Total size cap across all namespaces. Defaults to 200 MB. */
  maxBytes?: number;
}

export interface DiskCache {
  getJson<T = unknown>(ns: string, key: string): Promise<T | undefined>;
  setJson(ns: string, key: string, value: unknown, ttlMs: number): Promise<void>;
  getBytes(ns: string, key: string): Promise<Uint8Array | undefined>;
  /** Without `ttlMs` the entry never expires (it can still be pruned). */
  setBytes(ns: string, key: string, bytes: Uint8Array, ttlMs?: number): Promise<void>;
  /** Removes the oldest entries by mtime until the total is within `maxBytes`. */
  prune(): Promise<void>;
}

const DEFAULT_MAX_BYTES = 200 * 1024 * 1024;
const PRUNE_EVERY_MS = 60_000;
const ORPHAN_TMP_MS = 60_000;
const HEADER_BYTES = 8;
const NAMESPACE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const isMissing = (err: unknown) => {
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

function log(what: string, err: unknown): void {
  const reason = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[botticelli] cache: ${what}: ${reason}\n`);
}

export function createDiskCache(opts: DiskCacheOptions = {}): DiskCache {
  const dir = path.resolve(
    opts.dir ?? (process.env.BOTTICELLI_CACHE_DIR || path.join(homedir(), '.cache', 'botticelli'))
  );
  const now = opts.now ?? Date.now;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  let lastPrune = Number.NEGATIVE_INFINITY;
  let pruning: Promise<void> | undefined;

  function entryPath(ns: string, key: string, ext: 'json' | 'bin'): string {
    if (!NAMESPACE.test(ns)) throw new RefusedError(`Invalid cache namespace ${JSON.stringify(ns)}`);
    return path.join(dir, ns, `${createHash('sha256').update(ns + key).digest('hex')}.${ext}`);
  }

  async function write(file: string, data: string | Uint8Array): Promise<void> {
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(tmp, data, { mode: 0o600 });
      await rename(tmp, file);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  /** The file's content, or undefined on a miss. Logs real I/O errors. */
  async function read(file: string): Promise<Buffer | undefined> {
    try {
      return await readFile(file);
    } catch (err) {
      if (!isMissing(err)) log(`cannot read ${file}`, err);
      return undefined;
    }
  }

  const drop = (file: string) => rm(file, { force: true }).catch(() => undefined);

  async function runPrune(): Promise<void> {
    lastPrune = now();
    try {
      const files: Array<{ file: string; size: number; mtimeMs: number }> = [];
      let namespaces: Dirent[];
      try {
        namespaces = await readdir(dir, { withFileTypes: true });
      } catch (err) {
        if (isMissing(err)) return;
        throw err;
      }
      for (const ns of namespaces) {
        if (!ns.isDirectory()) continue;
        for (const name of await readdir(path.join(dir, ns.name))) {
          const file = path.join(dir, ns.name, name);
          if (name.endsWith('.tmp')) {
            // A write that died half way: leave fresh ones (maybe in flight), drop old ones.
            const s = await stat(file).catch(() => undefined);
            if (s?.isFile() && Date.now() - s.mtimeMs > ORPHAN_TMP_MS) await rm(file, { force: true });
            continue;
          }
          if (!name.endsWith('.json') && !name.endsWith('.bin')) continue;
          try {
            const s = await stat(file);
            if (s.isFile()) files.push({ file, size: s.size, mtimeMs: s.mtimeMs });
          } catch {
            // Removed under us: not part of the total any more.
          }
        }
      }
      let total = files.reduce((sum, f) => sum + f.size, 0);
      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const f of files) {
        if (total <= maxBytes) break;
        await rm(f.file, { force: true });
        total -= f.size;
      }
    } catch (err) {
      log('prune failed', err);
    }
  }

  function prune(): Promise<void> {
    pruning ??= runPrune().finally(() => {
      pruning = undefined;
    });
    return pruning;
  }

  async function afterSet(): Promise<void> {
    if (now() - lastPrune >= PRUNE_EVERY_MS) await prune();
  }

  return {
    async getJson<T = unknown>(ns: string, key: string): Promise<T | undefined> {
      const file = entryPath(ns, key, 'json');
      const raw = await read(file);
      if (!raw) return undefined;
      try {
        const entry = JSON.parse(raw.toString('utf8')) as { expiresAt?: number | null; value?: unknown } | null;
        // `null` is how JSON spells an infinite expiry: the entry never expires.
        if (!entry || (entry.expiresAt !== null && typeof entry.expiresAt !== 'number') || !('value' in entry)) {
          throw new Error('bad shape');
        }
        if (entry.expiresAt !== null && now() >= entry.expiresAt) {
          await drop(file);
          return undefined;
        }
        return entry.value as T;
      } catch {
        await drop(file);
        return undefined;
      }
    },

    async setJson(ns, key, value, ttlMs) {
      const file = entryPath(ns, key, 'json');
      try {
        const expiresAt = now() + ttlMs;
        if (Number.isNaN(expiresAt)) throw new Error(`invalid ttl ${ttlMs}`);
        // JSON has no Infinity: +Infinity is stored as null (never expires), -Infinity as 0.
        const stored = Number.isFinite(expiresAt) ? expiresAt : expiresAt > 0 ? null : 0;
        await write(file, JSON.stringify({ expiresAt: stored, value }));
      } catch (err) {
        log(`cannot write ${file}`, err);
        return;
      }
      await afterSet();
    },

    async getBytes(ns, key) {
      const file = entryPath(ns, key, 'bin');
      const raw = await read(file);
      if (!raw) return undefined;
      if (raw.length < HEADER_BYTES) {
        await drop(file);
        return undefined;
      }
      const expiresAt = raw.readDoubleBE(0);
      if (Number.isNaN(expiresAt) || now() >= expiresAt) {
        await drop(file);
        return undefined;
      }
      return new Uint8Array(raw.subarray(HEADER_BYTES));
    },

    async setBytes(ns, key, bytes, ttlMs) {
      const file = entryPath(ns, key, 'bin');
      try {
        const out = Buffer.alloc(HEADER_BYTES + bytes.byteLength);
        out.writeDoubleBE(ttlMs === undefined ? Number.POSITIVE_INFINITY : now() + ttlMs, 0);
        out.set(bytes, HEADER_BYTES);
        await write(file, out);
      } catch (err) {
        log(`cannot write ${file}`, err);
        return;
      }
      await afterSet();
    },

    prune,
  };
}
