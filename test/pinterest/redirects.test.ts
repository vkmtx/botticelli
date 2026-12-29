// Resource calls ask for redirects to be handed back, and follow only a few, only to Pinterest over
// https. Cookies and the CSRF token go to Pinterest's own hosts and are taken only from them.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { img, json, rr, tmpFile } from './helpers.js';

beforeEach(() => {
  vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
});
afterEach(() => vi.unstubAllEnvs());

const feed = (id: string) => json(rr([{ type: 'pin', id, images: { orig: img(`h${id}`) } }], '-end-'));
const to = (location: string, status = 302, cookie?: string) => {
  const res = new Response(null, { status, headers: { location } });
  if (cookie) res.headers.append('set-cookie', cookie);
  return res;
};

function cookieFile(): string {
  const file = tmpFile('pinterest.cookie');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '_pinterest_sess=FAKE-SESS; csrftoken=FAKE-CSRF', { mode: 0o600 });
  return file;
}

function site(answer: (url: URL, n: number) => Response) {
  const seen: { url: URL; headers: Headers; redirect?: RequestInit['redirect'] }[] = [];
  const transport: Transport = async (url, init) => {
    seen.push({ url: new URL(url), headers: new Headers(init?.headers), redirect: init?.redirect });
    return answer(new URL(url), seen.length);
  };
  return { seen, src: createPinterestSource({ transport, registryFile: tmpFile(), cookieFile: cookieFile() }) };
}

describe('redirects of a resource call', () => {
  it.each([
    ['another host', 'https://other.example/x', 'other.example'],
    ['a host that only starts like Pinterest', 'https://www.pinterest.com.other.example/x', 'www.pinterest.com.other.example'],
    ['an address on this machine', 'https://127.0.0.1/x', '127.0.0.1'],
    ['plain http', 'http://www.pinterest.com/x', 'www.pinterest.com'],
    ['another port', 'https://www.pinterest.com:8443/x', 'www.pinterest.com:8443'],
    ['an address with a user name', 'https://user@www.pinterest.com/x', 'www.pinterest.com'],
    ['another domain ending', 'https://www.pinterest.tk/x', 'www.pinterest.tk'],
  ])('to %s is refused, and nothing is sent there', async (_n, location, host) => {
    const s = site((url) => (url.href === new URL(location).href ? feed('666') : to(location)));
    const err = await s.src.search('cats', { limit: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).toContain(`BaseSearchResource: redirects to ${host}, which is not a Pinterest address over https`);
    expect(s.seen.map((r) => r.url.host)).toEqual(['www.pinterest.com']);
    expect(s.seen[0]!.redirect).toBe('manual');
  });

  it('to a regional Pinterest host is followed, with the headers of the login and the cookies set on the way', async () => {
    const s = site((url) => (url.hostname === 'br.pinterest.com' ? feed('1') : to('https://br.pinterest.com/resource/x/', 302, 'region=br; Path=/')));
    expect((await s.src.search('cats', { limit: 1 })).refs[0]!.id).toBe('1');
    expect(s.seen).toHaveLength(2);
    expect(s.seen[1]!.redirect).toBe('manual');
    expect(s.seen[1]!.headers.get('cookie')).toBe('_pinterest_sess=FAKE-SESS; csrftoken=FAKE-CSRF; region=br');
    expect(s.seen[1]!.headers.get('x-csrftoken')).toBe('FAKE-CSRF');
    expect(s.seen[1]!.headers.get('x-pinterest-pws-handler')).toBeTruthy();
  });

  it('three hops are followed, a relative location included, a fourth is not', async () => {
    const three = site((url, n) => (n <= 3 ? to(`/hop${n}`) : feed(url.pathname.slice(4))));
    expect((await three.src.search('cats', { limit: 1 })).refs[0]!.id).toBe('3');

    const loop = site((_url, n) => to(`/hop${n}`));
    const err = await loop.src.search('cats', { limit: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).toContain('redirects more than 3 times');
    expect(loop.seen).toHaveLength(4);
  });

  it('a redirect that names no usable address is an error of the endpoint', async () => {
    const err = await site(() => to('https://')).src.search('cats').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).toContain('redirects to an address that cannot be read');
    const none = await site(() => new Response(null, { status: 302 })).src.search('cats').catch((e: unknown) => e);
    expect((none as Error).message).toContain('BaseSearchResource: HTTP 302');
  });
});

describe('redirects of the login check', () => {
  it('are not followed to another host either', async () => {
    const seen: string[] = [];
    const cookies = [{ name: '_pinterest_sess', value: 'FAKE-SESS', domain: '.pinterest.com', path: '/', expires: -1 }];
    const file = tmpFile('pinterest.cookie');
    const src = createPinterestSource({
      // follows by itself unless told not to, as a real fetch does
      transport: async (url, init) => {
        seen.push(new URL(url).host);
        if (init?.redirect === 'manual') return to('https://other.example/x');
        seen.push('other.example');
        return feed('1');
      },
      registryFile: tmpFile(),
      defaultCookieFile: file,
      loginTimeoutMs: 50,
      launchLoginBrowser: async () => ({
        on: () => {},
        newContext: async () => ({ newPage: async () => ({ on: () => {}, goto: async () => null }), cookies: async () => cookies }),
        close: async () => {},
      }),
    });
    await expect(src.login()).rejects.toThrow(/could not confirm the Pinterest login/);
    expect(new Set(seen)).toEqual(new Set(['www.pinterest.com']));
    expect(fs.existsSync(file)).toBe(false);
  });
});
