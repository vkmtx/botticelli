// The login and the search cache: a page is stored under the login state it was found with, a refused
// cookie file fails even when the cache holds the query, and a fixed file is read again without a restart.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Transport } from '../../src/core/types.js';
import { cachedSearch } from '../../src/server/context.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { cleanup, makeCtx } from '../server/helpers.js';
import { img, json, rr, tmpFile } from './helpers.js';

afterEach(cleanup);

const pin = (id: string) => ({ type: 'pin', id, images: { orig: img(`h${id}`) } });
const feed = (ids: string[]) => json(rr({ results: ids.map(pin) }));
const refusal = (status: number) => json({ resource_response: { error: { message: 'nope', http_status: status } } }, status);
const sentLogin = (init?: RequestInit) => (new Headers(init?.headers).get('cookie') ?? '').includes('_pinterest_sess');

function cookieFile(mode = 0o600): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-login-'));
  const file = path.join(dir, 'pinterest.cookie');
  fs.writeFileSync(file, '_pinterest_sess=S; csrftoken=T');
  fs.chmodSync(file, mode);
  return file;
}

describe('login and the search cache', () => {
  it('stores an anonymous fallback page under the logged-out key, so a working login later is not served it', async () => {
    const file = cookieFile();
    const ctx = await makeCtx();
    const refusing: Transport = async (_url, init) => (sentLogin(init) ? refusal(401) : feed(['111']));
    const first = createPinterestSource({ transport: refusing, registryFile: tmpFile(), cookieFile: file });
    expect((await cachedSearch(ctx, first, 'cats', { limit: 1 })).refs[0]!.id).toBe('111');
    expect(first.capabilities().visualSearch).toBe(false);

    let calls = 0;
    const working: Transport = async () => {
      calls++;
      return feed(['999']);
    };
    const second = createPinterestSource({ transport: working, registryFile: tmpFile(), cookieFile: file });
    expect((await cachedSearch(ctx, second, 'cats', { limit: 1 })).refs[0]!.id).toBe('999');
    expect(calls).toBe(1);
  });

  it.skipIf(process.platform === 'win32')('a refused cookie file fails the search even when the cache holds the query', async () => {
    const file = cookieFile();
    const ctx = await makeCtx();
    const ok = createPinterestSource({ transport: async () => feed(['1']), registryFile: tmpFile(), cookieFile: file });
    await cachedSearch(ctx, ok, 'cats', { limit: 1 });

    fs.chmodSync(file, 0o644);
    const later = createPinterestSource({ transport: async () => feed(['1']), registryFile: tmpFile(), cookieFile: file });
    await expect(cachedSearch(ctx, later, 'cats', { limit: 1 })).rejects.toThrow(/can be read by other users/);
  });

  it.skipIf(process.platform === 'win32')('visual_search reports the refusal on every call and reads a fixed file again', async () => {
    const file = cookieFile(0o644);
    const source = createPinterestSource({ transport: async () => feed(['7']), registryFile: tmpFile(), cookieFile: file });
    await expect(source.visualSearch!('123')).rejects.toThrow(/chmod 600/);
    expect(source.capabilities().visualSearch).toBe(true);
    await expect(source.visualSearch!('123')).rejects.toThrow(/chmod 600/);
    fs.chmodSync(file, 0o600);
    await expect(source.visualSearch!('123', { limit: 1 })).resolves.toMatchObject({ refs: [{ id: '7' }] });
  });

  it.skipIf(process.platform === 'win32')('reads a fixed cookie file again without a restart', async () => {
    const file = cookieFile(0o644);
    const source = createPinterestSource({ transport: async () => feed(['1']), registryFile: tmpFile(), cookieFile: file });
    await expect(source.search('cats', { limit: 1 })).rejects.toThrow(/chmod 600/);
    fs.chmodSync(file, 0o600);
    await expect(source.search('cats', { limit: 1 })).resolves.toMatchObject({ refs: [{ id: '1' }] });
    expect(source.capabilities().visualSearch).toBe(true);
  });
});
