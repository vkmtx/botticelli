// Is the login still the one in the file, and does Pinterest still take it? Offline.
// Pinterest answers a session it does not accept with 200, as logged out, and sets `_auth=0`
// (seen live on 2026-12-28 with a made-up session value).
// No message may carry a cookie value: the secrets below are asserted absent.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { img, json, resourceName, rr, tmpFile } from './helpers.js';

const SESS = 'SECRET-SESSION-VALUE';
const SESS2 = 'SECRET-FRESH-SESSION';
const ANON = 'SECRET-ANON-SESSION';
const PIN = '777';
const VS = 'VisualSearchFlashlightUnifiedResource';

beforeEach(() => vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', ''));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const DAY = 24 * 60 * 60;
const daysFromNow = (days: number) => Math.floor(Date.now() / 1000) + days * DAY;
/** A Netscape cookie file whose session ends in `days`. */
function write(file: string, sess: string, days = 300, mode = 0o600): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `.pinterest.com\tTRUE\t/\tTRUE\t${daysFromNow(days)}\t_pinterest_sess\t${sess}\n`);
  fs.chmodSync(file, mode);
  return file;
}
const noSecrets = (value: unknown) => {
  const text = JSON.stringify(value) ?? '';
  for (const s of [SESS, SESS2, ANON]) expect(text).not.toContain(s);
};

const pin = (id: string) => ({ type: 'pin', id, images: { orig: img(`h${id}`) } });
const refused = (status = 401) => json({ resource_response: { error: { message: 'nope', http_status: status } } }, status);
function ok(name: string): Response {
  if (name === 'BoardResource') return json(rr({ id: '555', name: 'B', pin_count: 1 }));
  if (name === 'PinResource') return json(rr(pin(PIN)));
  return json(rr([pin('1')], '-end-'));
}
/** What Pinterest adds to an answer it gives as logged out. */
function asLoggedOut(res: Response): Response {
  res.headers.append('set-cookie', '_auth=0; Domain=.pinterest.com; Path=/; Secure');
  res.headers.append('set-cookie', `_pinterest_sess=${ANON}; Domain=.pinterest.com; Path=/; Secure`);
  return res;
}

type Call = { name: string; cookie: string | null };
function make(answer: (call: Call, calls: Call[]) => Response | Promise<Response>, file: string, explicit = false) {
  const calls: Call[] = [];
  const transport: Transport = async (url, init) => {
    const call = { name: resourceName(url), cookie: new Headers(init?.headers).get('cookie') };
    calls.push(call);
    return answer(call, calls);
  };
  const src = createPinterestSource({ transport, registryFile: tmpFile(), ...(explicit ? { cookieFile: file } : { defaultCookieFile: file }) });
  const probes = () => calls.filter((c) => c.name === VS);
  return { src, calls, probes };
}
/** A site that takes `good` only: anyone else is served as logged out, and visual search refuses them. */
const siteFor = (good: string) => (c: Call) => {
  if (c.cookie?.includes(good)) return ok(c.name);
  if (c.name === VS) return refused();
  return c.cookie ? asLoggedOut(ok(c.name)) : ok(c.name);
};

describe('a session Pinterest quietly serves as logged out', () => {
  type Src = ReturnType<typeof make>['src'];
  it.each<[string, (s: Src) => Promise<unknown>]>([
    ['search', (s) => s.search('cats', { limit: 1 })],
    ['related', (s) => s.related!(PIN, { limit: 1 })],
    ['get', (s) => s.get!(PIN)],
    ['collection', (s) => s.collection!('u/b', { limit: 1 })],
  ])('%s: confirmed once, then dropped with the notice, and the call is answered anonymously', async (_n, run) => {
    const file = write(tmpFile('pinterest.cookie'), SESS);
    const t = make(siteFor('nobody'), file);
    await expect(run(t.src)).resolves.toBeDefined();
    expect(t.probes()).toEqual([{ name: VS, cookie: `_pinterest_sess=${SESS}` }]);
    expect(t.calls.at(-1)!.cookie).toBeNull();
    expect(t.src.capabilities().visualSearch).toBe(false);
    expect(t.src.notice!()).toContain('The Pinterest session expired');
    expect(t.src.notice!()).toContain(file);
    noSecrets(t.src.notice!());

    // it stays dropped while the file is the same, and is not asked about again
    t.calls.length = 0;
    await t.src.search('dogs', { limit: 1 });
    expect(t.calls).toEqual([{ name: 'BaseSearchResource', cookie: null }]);
  });

  it('one odd answer does not drop a session that works, nor replace its cookies', async () => {
    const t = make((c, calls) => (calls.length === 1 ? asLoggedOut(ok(c.name)) : siteFor(SESS)(c)), write(tmpFile('pinterest.cookie'), SESS));
    expect((await t.src.search('cats', { limit: 1 })).refs).toHaveLength(1);
    expect(t.probes()).toHaveLength(1);
    expect(t.src.notice!()).toBeUndefined();
    await t.src.search('dogs', { limit: 1 });
    expect(t.calls.at(-1)).toEqual({ name: 'BaseSearchResource', cookie: `_pinterest_sess=${SESS}` });
  });

  it.each<[string, () => Response]>([
    ['is gone', () => new Response('gone', { status: 404 })],
    ['cannot be reached', () => { throw new TypeError('fetch failed'); }],
  ])('a check that %s proves nothing: the session stays', async (_n, probe) => {
    const t = make((c) => (c.name === VS ? probe() : asLoggedOut(ok(c.name))), write(tmpFile('pinterest.cookie'), SESS));
    expect((await t.src.search('cats', { limit: 1 })).refs).toHaveLength(1);
    expect(t.src.notice!()).toBeUndefined();
    expect(t.src.capabilities().visualSearch).toBe(true);
    expect(t.calls.filter((c) => c.name !== VS)).toHaveLength(1);
  });

  it('the check is shared by calls at the same time and not repeated on every answer', async () => {
    const t = make((c) => (c.name === VS ? ok(c.name) : asLoggedOut(ok(c.name))), write(tmpFile('pinterest.cookie'), SESS));
    vi.useFakeTimers({ toFake: ['Date'] });
    await Promise.all(['a', 'b', 'c'].map((q) => t.src.search(q, { limit: 1 })));
    await t.src.search('d', { limit: 1 });
    expect(t.probes()).toHaveLength(1);
    // the session may end later: it is asked about again
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    await t.src.search('e', { limit: 1 });
    expect(t.probes()).toHaveLength(2);
  });

  /** The first answer renews the session cookie to SESS2; the second one comes back as logged out. */
  const renewing = (visualSearch: (c: Call) => Response | Promise<Response>) => {
    const t = make((c) => {
      if (c.name === VS) return visualSearch(c);
      const nth = t.calls.filter((x) => x.name !== VS).length;
      const res = ok(c.name);
      if (nth === 1) res.headers.append('set-cookie', `_pinterest_sess=${SESS2}; Path=/`);
      return nth === 2 ? asLoggedOut(res) : res;
    }, write(tmpFile('pinterest.cookie'), SESS));
    return t;
  };
  const threeSearches = async (t: ReturnType<typeof make>) => {
    for (const q of ['a', 'b', 'c']) await t.src.search(q, { limit: 1 });
  };

  it('the session asked about is the one in use: a renewed cookie that works is kept, though the one in the file no longer does', async () => {
    const t = renewing(siteFor(SESS2));
    await threeSearches(t);
    expect(t.probes()).toEqual([{ name: VS, cookie: `_pinterest_sess=${SESS2}` }]);
    expect(t.calls.at(-1)).toEqual({ name: 'BaseSearchResource', cookie: `_pinterest_sess=${SESS2}` });
    expect(t.src.notice!()).toBeUndefined();
  });

  it('when only the cookies of the file still work, the session goes back to them', async () => {
    const t = renewing(siteFor(SESS));
    await threeSearches(t);
    expect(t.probes().map((c) => c.cookie)).toEqual([`_pinterest_sess=${SESS2}`, `_pinterest_sess=${SESS}`]);
    expect(t.calls.at(-1)).toEqual({ name: 'BaseSearchResource', cookie: `_pinterest_sess=${SESS}` });
    expect(t.src.notice!()).toBeUndefined();
    expect(t.src.capabilities().visualSearch).toBe(true);
  });

  it('when Pinterest refuses both, the login is dropped with the notice', async () => {
    const t = renewing(() => refused());
    await threeSearches(t);
    expect(t.probes()).toHaveLength(2);
    expect(t.calls.at(-1)!.cookie).toBeNull();
    expect(t.src.notice!()).toContain('The Pinterest session expired');
    noSecrets(t.src.notice!());
  });

  it('a refusal of the renewed cookies with no answer about the ones in the file proves nothing: the login stays', async () => {
    const t = renewing((c) => (c.cookie?.includes(SESS2) ? refused() : new Response('gone', { status: 404 })));
    await threeSearches(t);
    expect(t.src.notice!()).toBeUndefined();
    expect(t.calls.at(-1)!.cookie).toBe(`_pinterest_sess=${SESS2}`);
  });

  it('logged out, the same cookie means nothing', async () => {
    const t = make((c) => asLoggedOut(ok(c.name)), tmpFile('pinterest.cookie'));
    await t.src.search('cats', { limit: 1 });
    expect(t.calls).toHaveLength(1);
    expect(t.src.notice!()).toBeUndefined();
  });

  it('a logout while the check runs leaves no notice', async () => {
    const file = write(tmpFile('pinterest.cookie'), SESS);
    const t = make(async (c) => {
      if (c.name === VS) await t.src.logout!();
      return siteFor('nobody')(c);
    }, file);
    await expect(t.src.search('cats', { limit: 1 })).resolves.toBeDefined();
    expect(t.src.notice!()).toBeUndefined();
    expect(t.calls.at(-1)!.cookie).toBeNull();
  });

  it('a logout while the check runs asks nothing more with the cookies of the file', async () => {
    const t = renewing(async (c) => {
      if (c.name === VS) await t.src.logout!();
      return refused();
    });
    await threeSearches(t);
    expect(t.probes().map((c) => c.cookie)).toEqual([`_pinterest_sess=${SESS2}`]);
    expect(t.calls.at(-1)!.cookie).toBeNull();
    expect(t.src.notice!()).toBeUndefined();
  });

  it('a cancel while the check runs ends the call at once and says nothing about the session', async () => {
    const ctl = new AbortController();
    const reason = new Error('cancelled');
    const t = make((c) => {
      if (c.name !== VS) return asLoggedOut(ok(c.name));
      ctl.abort(reason);
      return new Promise<Response>(() => {});
    }, write(tmpFile('pinterest.cookie'), SESS));
    vi.stubEnv('BOTTICELLI_TIMEOUT_MS', '300');
    await expect(t.src.search('cats', { limit: 1, signal: ctl.signal })).rejects.toBe(reason);
    expect(t.src.notice!()).toBeUndefined();
    expect(t.src.capabilities().visualSearch).toBe(true);
  });
});

describe('a cookie file that changes while its login works', () => {
  const anyone = (c: Call) => ok(c.name);
  const last = (t: ReturnType<typeof make>) => t.calls.at(-1)!.cookie;

  it.each([
    ['the default file', false],
    ['the file of the env var', true],
  ])('%s: the new login is used from the next call, and health shows its date', async (_n, explicit) => {
    const file = write(tmpFile('pinterest.cookie'), SESS, 3);
    const t = make(anyone, file, explicit);
    const before = await t.src.health!();
    expect(before.login?.warning).toContain('less than 7 days');

    write(file, SESS2, 300);
    const after = await t.src.health!();
    expect(after.login).toMatchObject({ loggedIn: true, expires: new Date(daysFromNow(300) * 1000).toISOString().slice(0, 10) });
    expect(after.login?.warning).toBeUndefined();
    expect(last(t)).toBe(`_pinterest_sess=${SESS2}`);
    expect(t.src.notice!()).toBeUndefined();
    noSecrets([before, after]);
  });

  it('an unchanged file does not undo the cookies Pinterest set since', async () => {
    const t = make((c, calls) => {
      const res = ok(c.name);
      if (calls.length === 1) res.headers.append('set-cookie', 'csrftoken=new; Path=/');
      return res;
    }, write(tmpFile('pinterest.cookie'), SESS));
    await t.src.search('a', { limit: 1 });
    await t.src.search('b', { limit: 1 });
    expect(last(t)).toBe(`_pinterest_sess=${SESS}; csrftoken=new`);
  });

  it('a new file that is refused leaves the working login in use, and notice and health say so until it is fixed', async () => {
    const file = write(tmpFile('pinterest.cookie'), SESS);
    const t = make(anyone, file);
    await t.src.search('a', { limit: 1 });

    fs.writeFileSync(file, 'nothing of use\n');
    await expect(t.src.search('b', { limit: 1 })).resolves.toBeDefined();
    await expect(t.src.search('c', { limit: 1 })).resolves.toBeDefined();
    expect(last(t)).toBe(`_pinterest_sess=${SESS}`);
    const said = `The Pinterest cookie file changed and the new one was refused, so the login read before it stays in use. The Pinterest login file ${file} has no live _pinterest_sess cookie`;
    expect(t.src.notice!()).toContain(said);
    expect(t.src.capabilities().visualSearch).toBe(true);
    expect((await t.src.health!()).login).toMatchObject({ loggedIn: true, from: 'default', file, warning: expect.stringContaining(said) });

    write(file, SESS2);
    await t.src.search('d', { limit: 1 });
    expect(last(t)).toBe(`_pinterest_sess=${SESS2}`);
    expect(t.src.notice!()).toBeUndefined();
  });

  it('when that older login ends, calls fail with the reason the new file was refused', async () => {
    const file = write(tmpFile('pinterest.cookie'), SESS);
    let alive = true;
    const t = make((c) => (c.cookie && !alive ? refused() : ok(c.name)), file);
    await t.src.search('a', { limit: 1 });
    fs.writeFileSync(file, 'nothing of use\n');
    await t.src.search('b', { limit: 1 });
    alive = false;
    const err = await t.src.search('c', { limit: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as Error).message).toContain('has no live _pinterest_sess cookie');
    expect(t.src.notice!()).toBeUndefined();
  });

  it('a file of the env var that is deleted after a refusal keeps the login, with nothing left to say', async () => {
    const file = write(tmpFile('pinterest.cookie'), SESS);
    const t = make(anyone, file, true);
    await t.src.search('a', { limit: 1 });
    fs.writeFileSync(file, 'nothing of use\n');
    await t.src.search('b', { limit: 1 });
    expect(t.src.notice!()).toBeDefined();
    fs.unlinkSync(file);
    await t.src.search('c', { limit: 1 });
    expect(last(t)).toBe(`_pinterest_sess=${SESS}`);
    expect(t.src.notice!()).toBeUndefined();
  });

  it('logout after a refused change clears the notice with the login', async () => {
    const file = write(tmpFile('pinterest.cookie'), SESS);
    const t = make(anyone, file);
    await t.src.search('a', { limit: 1 });
    fs.writeFileSync(file, 'nothing of use\n');
    await t.src.search('b', { limit: 1 });
    await t.src.logout!();
    expect(t.src.notice!()).toBeUndefined();
    await t.src.search('c', { limit: 1 });
    expect(last(t)).toBeNull();
  });
});
