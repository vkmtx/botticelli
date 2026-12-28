// The optional login (ADR 0004), offline: a cookie file, a fake Transport, no network.
// No test output or error may carry a cookie value: the secrets below are asserted absent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapabilityError, RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { createSession } from '../../src/sources/pinterest/session.js';
import { decodeCursor, img, json, resourceName, rr, sentOptions, tmpFile } from './helpers.js';

const SESS = 'SECRET-SESSION-VALUE';
const CSRF = 'SECRET-CSRF-VALUE';
const PIN = '1128714725389331478';
const NEW_PAGE_HINT = /chmod|cookie/i;

const dirs: string[] = [];
function cookieFile(content = `_pinterest_sess=${SESS}; csrftoken=${CSRF}; other=3`, mode = 0o600): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-login-'));
  dirs.push(dir);
  const file = path.join(dir, 'pinterest.cookie');
  fs.writeFileSync(file, content);
  fs.chmodSync(file, mode);
  return file;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const pin = (id: string) => ({ type: 'pin', id, images: { orig: img(`h${id}`) } });
const feed = (ids: string[], bookmark?: string) => json(rr({ results: ids.map(pin) }, bookmark));
const refused = (status: number) => json({ resource_response: { error: { message: 'nope', http_status: status } } }, status);

type Seen = { url: string; name: string; headers: Headers };
/** `handler` answers a request; every request is recorded with its headers. */
function fake(handler: (name: string, n: number, url: string) => Response) {
  const seen: Seen[] = [];
  const counts: Record<string, number> = {};
  const transport: Transport = async (url, init) => {
    const name = resourceName(url);
    const host = new URL(url).host;
    seen.push({ url, name: host.endsWith('.pinimg.com') ? 'cdn' : host === 'pin.it' ? 'short' : name, headers: new Headers(init?.headers) });
    counts[name] = (counts[name] ?? 0) + 1;
    return handler(name, counts[name]!, url);
  };
  return { transport, seen };
}
const resources = (seen: Seen[]) => seen.filter((s) => s.url.includes('/resource/'));

const make = (transport: Transport, file?: string) =>
  createPinterestSource({ transport, registryFile: tmpFile(), ...(file ? { cookieFile: file } : {}) });

describe('session', () => {
  it('a seeded session sends the seed, reset() restores it, drop() forgets it for good', () => {
    const s = createSession(new Map([['_pinterest_sess', 'a'], ['csrftoken', 'tok']]));
    expect(s.loggedIn()).toBe(true);
    expect(s.headers()).toEqual({ Cookie: '_pinterest_sess=a; csrftoken=tok', 'X-CSRFToken': 'tok' });
    s.reset();
    expect(s.headers().Cookie).toBe('_pinterest_sess=a; csrftoken=tok');
    s.drop();
    expect(s.loggedIn()).toBe(false);
    expect(s.headers()).toEqual({});
    s.reset();
    expect(s.headers()).toEqual({});
  });

  it('an unseeded session is anonymous and reset() empties it', () => {
    const s = createSession();
    expect(s.loggedIn()).toBe(false);
    expect(s.headers()).toEqual({});
  });
});

describe('capabilities and configuration', () => {
  it('visualSearch is on when a cookie file is configured, off without one, off after the login is dropped', async () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    expect(make(fake(() => feed([])).transport).capabilities().visualSearch).toBe(false);

    const f = fake((name) => (name === 'VisualSearchFlashlightUnifiedResource' ? refused(401) : feed(['1'])));
    const src = make(f.transport, cookieFile());
    expect(src.capabilities().visualSearch).toBe(true);
    await expect(src.visualSearch!(PIN, { limit: 1 })).rejects.toBeInstanceOf(CapabilityError);
    expect(src.capabilities().visualSearch).toBe(false);
  });

  it('BOTTICELLI_PINTEREST_COOKIE_FILE is the default, and an empty value is unset', async () => {
    const f = fake(() => feed(['1']));
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', cookieFile());
    const src = createPinterestSource({ transport: f.transport, registryFile: tmpFile() });
    expect(src.capabilities().visualSearch).toBe(true);
    await src.search('cats', { limit: 1 });
    expect(resources(f.seen)[0]!.headers.get('cookie')).toContain(`_pinterest_sess=${SESS}`);

    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    expect(createPinterestSource({ transport: f.transport, registryFile: tmpFile() }).capabilities().visualSearch).toBe(false);
  });
});

describe('the cookie goes where it should', () => {
  it('Cookie and X-CSRFToken go on every resource call', async () => {
    const f = fake((_n, n) => feed([`${n}a`, `${n}b`], 'bm'));
    await make(f.transport, cookieFile()).search('cats', { limit: 4 });
    const calls = resources(f.seen);
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) {
      expect(c.headers.get('cookie')).toBe(`_pinterest_sess=${SESS}; csrftoken=${CSRF}; other=3`);
      expect(c.headers.get('x-csrftoken')).toBe(CSRF);
    }
  });

  it('never on CDN downloads, pin.it short links or anything outside /resource/', async () => {
    const f = fake((_name, _n, url) => {
      if (new URL(url).host === 'pin.it') return new Response(null, { status: 302, headers: { location: `https://www.pinterest.com/pin/${PIN}/` } });
      if (new URL(url).host.endsWith('.pinimg.com')) return new Response(new Uint8Array([0xff, 0xd8]), { headers: { 'content-type': 'image/jpeg' } });
      return feed(['1']);
    });
    const src = make(f.transport, cookieFile());
    await src.fetchImage('https://i.pinimg.com/originals/aa/bb/cc/x.jpg', 'original');
    await src.fetchVideo!('https://v1.pinimg.com/videos/x_720w.cmfv').catch(() => {});
    await src.related!('https://pin.it/abc', { limit: 1 });
    const outside = f.seen.filter((s) => !s.url.includes('/resource/'));
    expect(outside.length).toBeGreaterThanOrEqual(3);
    for (const s of outside) {
      expect(s.headers.get('cookie')).toBeNull();
      expect(s.headers.get('x-csrftoken')).toBeNull();
    }
  });

  it('a logged-out source sends no cookie on its first call', async () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    const f = fake(() => feed(['1']));
    await make(f.transport).search('cats', { limit: 1 });
    expect(resources(f.seen)[0]!.headers.get('cookie')).toBeNull();
  });
});

describe('a refused cookie file', () => {
  it.skipIf(process.platform === 'win32')('makes search, related and visualSearch fail with the RefusedError, naming the path, with no value', async () => {
    const file = cookieFile(`_pinterest_sess=${SESS}`, 0o644);
    const f = fake(() => feed(['1']));
    const src = make(f.transport, file);
    for (const run of [() => src.search('cats'), () => src.related!(PIN), () => src.visualSearch!(PIN)]) {
      const err = await run().then(
        () => undefined,
        (e: unknown) => e
      );
      expect(err).toBeInstanceOf(RefusedError);
      const message = (err as Error).message;
      expect(message).toContain('BOTTICELLI_PINTEREST_COOKIE_FILE');
      expect(message).toContain(file);
      expect(message).toMatch(NEW_PAGE_HINT);
      expect(message).not.toContain(SESS);
    }
    expect(f.seen).toEqual([]);
  });

  it('a missing file is refused the same way', async () => {
    const src = make(fake(() => feed(['1'])).transport, path.join(os.tmpdir(), 'botticelli-missing.cookie'));
    await expect(src.search('cats')).rejects.toBeInstanceOf(RefusedError);
  });

  it('the file is read on the first call; a refusal is not remembered, a good read is', async () => {
    const file = cookieFile();
    const f = fake(() => feed(['1']));
    const src = make(f.transport, file);
    expect(f.seen).toEqual([]);
    fs.unlinkSync(file); // gone before the first call: now it is refused
    await expect(src.search('cats')).rejects.toBeInstanceOf(RefusedError);
    fs.writeFileSync(file, `_pinterest_sess=${SESS}`, { mode: 0o600 });
    await expect(src.search('cats')).resolves.toBeDefined(); // fixed: read again
    fs.unlinkSync(file);
    await expect(src.search('cats')).resolves.toBeDefined(); // read once it worked
  });
});

describe('a login the site refuses (401 or 403)', () => {
  it.each([401, 403])('search: HTTP %i drops the login and the same call is retried once, anonymously', async (status) => {
    const f = fake((_name, n) => (n === 1 ? refused(status) : feed(['1', '2'])));
    const src = make(f.transport, cookieFile());
    const page = await src.search('cats', { limit: 2 });
    expect(page.refs.map((r) => r.key)).toEqual(['1', '2']);
    const calls = resources(f.seen);
    expect(calls[0]!.headers.get('cookie')).toContain(SESS);
    expect(calls[1]!.headers.get('cookie')).toBeNull();
    expect(calls[1]!.url.split('&_=')[0]).toBe(calls[0]!.url.split('&_=')[0]);
    expect(src.capabilities().visualSearch).toBe(false);
    // and the login stays dropped
    await src.search('dogs', { limit: 1 });
    expect(resources(f.seen).at(-1)!.headers.get('cookie')).toBeNull();
  });

  it('a 401 that arrives as a resource error inside an HTTP 200 counts too', async () => {
    const f = fake((_name, n) => (n === 1 ? json({ resource_response: { error: { message: 'Authentication failed.', http_status: 401 } } }) : feed(['1'])));
    const src = make(f.transport, cookieFile());
    expect((await src.search('cats', { limit: 1 })).refs).toHaveLength(1);
    expect(resources(f.seen)[1]!.headers.get('cookie')).toBeNull();
  });

  it('an anonymous failure is not a login failure and is not retried', async () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    const f = fake(() => refused(401));
    await expect(make(f.transport).search('cats')).rejects.toBeInstanceOf(SourceError);
    expect(resources(f.seen)).toHaveLength(1);
  });

  it('the error and the retry never carry the cookie value', async () => {
    const f = fake(() => refused(401));
    const err = await make(f.transport, cookieFile()).search('cats').then(
      () => undefined,
      (e: unknown) => e as Error
    );
    expect(err).toBeInstanceOf(SourceError);
    expect(err!.message).not.toContain(SESS);
    expect(err!.message).not.toContain(CSRF);
  });
});

describe('visualSearch', () => {
  const VS = 'VisualSearchFlashlightUnifiedResource';

  it('asks the flashlight resource for the pin and the crop, numbers kept as numbers', async () => {
    const f = fake(() => feed(['1', '2', '3']));
    const src = make(f.transport, cookieFile());
    const page = await src.visualSearch!(`https://www.pinterest.com/pin/${PIN}/`, { limit: 3, crop: { x: 0.1, y: 0.5, w: 0.4, h: 0.4 } });
    expect(page.refs.map((r) => r.key)).toEqual(['1', '2', '3']);

    const call = resources(f.seen)[0]!;
    expect(call.name).toBe(VS);
    expect(call.headers.get('x-pinterest-pws-handler')).toBe('www/pin/[id]/visual-search.js');
    expect(call.headers.get('x-pinterest-source-url')).toBe(`/pin/${PIN}/visual-search/?x=0.1&y=0.5&w=0.4&h=0.4&cropSource=6`);
    expect(new URL(call.url).searchParams.get('source_url')).toBe(`/pin/${PIN}/visual-search/?x=0.1&y=0.5&w=0.4&h=0.4&cropSource=6`);
    expect(sentOptions(call.url)).toEqual({
      pin_id: PIN,
      crop: { x: 0.1, y: 0.5, w: 0.4, h: 0.4 },
      crop_source: 5,
      entry_source: 'flashlight',
      entrypoint: 'deep_link',
      field_set_key: 'shopping_grid_item',
      is_shopping: false,
      source: 'deep_linking',
    });
  });

  it('without a crop it looks at the whole image', async () => {
    const f = fake(() => feed(['1']));
    await make(f.transport, cookieFile()).visualSearch!(PIN, { limit: 1 });
    expect(sentOptions(resources(f.seen)[0]!.url).crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('pages with the bookmark and a cursor', async () => {
    const f = fake((_name, n, url) => {
      const bookmarks = sentOptions(url).bookmarks as string[] | undefined;
      return n === 1 && !bookmarks ? feed(['1', '2'], 'bm1') : feed(['3', '4'], '-end-');
    });
    const src = make(f.transport, cookieFile());
    const first = await src.visualSearch!(PIN, { limit: 2 });
    expect(first.refs.map((r) => r.key)).toEqual(['1', '2']);
    expect(decodeCursor(first.next)).toEqual({ r: 'VisualSearchFlashlightUnifiedResource', bm: 'bm1', skip: 0 });

    const second = await src.visualSearch!(PIN, { limit: 2, cursor: first.next });
    expect(second.refs.map((r) => r.key)).toEqual(['3', '4']);
    expect(sentOptions(resources(f.seen).at(-1)!.url).bookmarks).toEqual(['bm1']);
    expect(second.next).toBeUndefined();
  });

  it('accepts a numeric id or a pin link, and refuses an e1_ id as anonymous', async () => {
    const f = fake(() => feed(['1']));
    const src = make(f.transport, cookieFile());
    await src.visualSearch!(`https://br.pinterest.com/pin/some-title--${PIN}/`, { limit: 1 });
    expect(sentOptions(resources(f.seen)[0]!.url).pin_id).toBe(PIN);
    const err = await src.visualSearch!('e1_abc').then(
      () => undefined,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(CapabilityError);
    expect((err as CapabilityError).capability).toBe('visualSearch');
  });

  it('refuses a crop outside the image before any request', async () => {
    const f = fake(() => feed(['1']));
    const src = make(f.transport, cookieFile());
    for (const crop of [{ x: 0.7, y: 0, w: 0.4, h: 1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: -0.1, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: 1, h: 1 }]) {
      await expect(src.visualSearch!(PIN, { crop })).rejects.toBeInstanceOf(RefusedError);
    }
    expect(f.seen).toEqual([]);
  });

  it('not logged in: a CapabilityError that says how to log in, and no request', async () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    const f = fake(() => feed(['1']));
    const err = await make(f.transport).visualSearch!(PIN).then(
      () => undefined,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(CapabilityError);
    expect((err as CapabilityError).capability).toBe('visualSearch');
    expect((err as Error).message).toContain('BOTTICELLI_PINTEREST_COOKIE_FILE');
    expect(f.seen).toEqual([]);
  });

  it.each([401, 403])('HTTP %i drops the login and throws a CapabilityError, with no anonymous retry', async (status) => {
    const f = fake(() => refused(status));
    const src = make(f.transport, cookieFile());
    const err = await src.visualSearch!(PIN, { limit: 3 }).then(
      () => undefined,
      (e: unknown) => e as CapabilityError
    );
    expect(err).toBeInstanceOf(CapabilityError);
    expect(err!.capability).toBe('visualSearch');
    expect(err!.message).toContain(
      'The Pinterest session expired (Pinterest refused the login), so Pinterest calls run anonymously. To log in again run `login pinterest`'
    );
    expect(err!.message).not.toContain(SESS);
    expect(resources(f.seen)).toHaveLength(1);

    // dropped for good: the next try fails before the network, with the same reason
    const again = await src.visualSearch!(PIN).then(
      () => undefined,
      (e: unknown) => e as CapabilityError
    );
    expect(again).toBeInstanceOf(CapabilityError);
    expect(again!.message).toContain('Pinterest refused the login');
    expect(resources(f.seen)).toHaveLength(1);
  });
});

describe('whyNot', () => {
  const ALL = ['search', 'related', 'collection', 'get', 'visualSearch'] as const;
  const noFile = path.join(os.tmpdir(), 'botticelli-no-such-folder', 'pinterest.cookie');

  it('logged out: says what turns visualSearch and related on, naming the login tool and the file', () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    const src = createPinterestSource({ transport: fake(() => feed([])).transport, registryFile: tmpFile(), defaultCookieFile: noFile });
    const needs = `it needs a Pinterest login. Put a cookie file of a logged-in pinterest.com session at ${noFile}, or set BOTTICELLI_PINTEREST_COOKIE_FILE to one. Or run \`login pinterest\` (in a terminal: \`botticelli login pinterest\`)`;
    expect(src.whyNot?.('visualSearch')).toBe(needs);
    // related itself works logged out, from a link or an id: the reason says so
    expect(src.whyNot?.('related')).toBe(
      `logged out, it works only from a pin link or a numeric pin id, because logged-out results carry no pin id. To start from a result, ${needs}`
    );
    for (const cap of ['search', 'collection', 'get'] as const) expect(src.whyNot?.(cap)).toBeUndefined();
  });

  it('visualSearch fails with the same words', async () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    const src = createPinterestSource({ transport: fake(() => feed([])).transport, registryFile: tmpFile(), defaultCookieFile: noFile });
    const err = await src.visualSearch!(PIN).catch((e: unknown) => e);
    expect((err as Error).message).toBe(`pinterest cannot visualSearch: ${src.whyNot?.('visualSearch')}`);
  });

  it('logged in: nothing to explain', async () => {
    const src = make(fake(() => feed(['1'])).transport, cookieFile());
    await src.search('cats', { limit: 1 });
    expect(ALL.map((cap) => src.whyNot?.(cap))).toEqual(ALL.map(() => undefined));
  });

  it('after Pinterest refused the login: the expiry notice, with no cookie value', async () => {
    const src = make(fake(() => refused(403)).transport, cookieFile());
    await src.visualSearch!(PIN, { limit: 1 }).catch(() => {});
    expect(src.notice!()).toContain('run `login pinterest`');
    expect(src.whyNot?.('visualSearch')).toBe(src.notice!());
    expect(src.whyNot?.('related')).toContain(src.notice!());
    expect(src.whyNot?.('related')).not.toContain(SESS);
  });
});
