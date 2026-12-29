// Auto-hunt, offline: when every Candidate of a capability fails, the source runs the Hunter once
// (fake browser), replays what it sniffed through the same transport, and promotes it only when
// the replay really answers the call. Sniffed requests are third-party input, so abuse comes first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError, RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import type { HuntBrowser, HuntResponse, LaunchBrowser } from '../../src/sources/pinterest/hunter.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { type Candidate, DEFAULT_ENDPOINTS } from '../../src/sources/pinterest/registry.js';
import { encodeCursor, fixture, img, json, resourceName, rr, tmpFile } from './helpers.js';

const ORIGIN = 'https://www.pinterest.com';
const HANDLER = 'www/search/[scope].js';
const dead: Candidate = { ...DEFAULT_ENDPOINTS.search![0]!, resource: 'DeadSearchResource' };
const notFound = () => json({ resource_response: { error: { message: 'Not found' } } }, 404);
const pin = (id: string) => ({ type: 'pin', id, images: { orig: img(`h${id}`) } });

/** What the Hunter should learn from the sniffed request below. */
const LEARNED: Candidate = {
  resource: 'NewSearchResource',
  handler: HANDLER,
  sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
  options: { query: '{query}', scope: 'pins' },
};

type Reply = Response | ((url: string) => Response);
/** Replies per resource name, in order; the last one repeats. Unknown resources answer 404. */
function fake(table: Record<string, Reply[]>) {
  const calls: string[] = [];
  const urls: string[] = [];
  const counts: Record<string, number> = {};
  const transport: Transport = async (url) => {
    const name = resourceName(url);
    calls.push(name);
    urls.push(url);
    const list = table[name];
    if (!list) return notFound();
    const i = Math.min(counts[name] ?? 0, list.length - 1);
    counts[name] = (counts[name] ?? 0) + 1;
    const r = list[i]!;
    if (typeof r === 'function') return r(url);
    return new Response(await r.clone().text(), { status: r.status, headers: r.headers });
  };
  return { transport, calls, urls };
}

/** The request the real site sends for a search of `query`, the way the browser reports it. */
function sniffed(query: string): HuntResponse {
  const u = new URL(`${ORIGIN}/resource/NewSearchResource/get/`);
  u.searchParams.set('source_url', `/search/pins/?q=${encodeURIComponent(query)}&rs=typed`);
  u.searchParams.set('data', JSON.stringify({ options: { query, scope: 'pins', bookmarks: ['x'] }, context: {} }));
  const url = u.toString();
  return {
    url: () => url,
    text: async () => '{"resource_response":{"data":{"results":[{"images":{"orig":{"url":"https://i.pinimg.com/a.jpg"}}}]}}}',
    request: () => ({ url: () => url, headers: () => ({ 'x-pinterest-pws-handler': HANDLER }) }),
  };
}

/** Any other resource request the real site sends, the way the browser reports it. */
function sniffedCall(resource: string, handler: string, sourceUrl: string, options: Record<string, unknown>): HuntResponse {
  const u = new URL(`${ORIGIN}/resource/${resource}/get/`);
  u.searchParams.set('source_url', sourceUrl);
  u.searchParams.set('data', JSON.stringify({ options, context: {} }));
  const url = u.toString();
  return {
    url: () => url,
    text: async () => '{"resource_response":{"data":{"images":{"orig":{"url":"https://i.pinimg.com/a.jpg"}}}}}',
    request: () => ({ url: () => url, headers: () => ({ 'x-pinterest-pws-handler': handler }) }),
  };
}

/** A fake browser that fires sniffed requests (a search by default) for every page it opens. */
function fakeBrowser(responses: (pageUrl: string) => HuntResponse[] = (url) => [sniffed(new URL(url).searchParams.get('q') ?? '')]) {
  const seen = { gotos: [] as string[], cookies: [] as unknown[], close: 0 };
  const browser: HuntBrowser = {
    newContext: async () => ({
      addCookies: async (cookies) => {
        seen.cookies.push(...cookies);
      },
      newPage: async () => {
        const listeners: ((r: HuntResponse) => void)[] = [];
        return {
          on: (_event, fn) => {
            listeners.push(fn);
          },
          goto: async (url) => {
            seen.gotos.push(url);
            for (const r of responses(url)) for (const fn of listeners) fn(r);
            return null;
          },
          waitForTimeout: async () => {},
          mouse: { wheel: async () => {} },
        };
      },
    }),
    close: async () => {
      seen.close++;
    },
  };
  const launchBrowser = vi.fn<LaunchBrowser>(async () => browser);
  return { seen, launchBrowser };
}

function setup(table: Record<string, Reply[]>, launchBrowser: LaunchBrowser = fakeBrowser().launchBrowser) {
  const f = fake({ DeadSearchResource: [notFound()], ...table });
  const file = tmpFile();
  const src = createPinterestSource({
    transport: f.transport,
    registryFile: file,
    endpoints: { ...DEFAULT_ENDPOINTS, search: [dead] },
    launchBrowser,
  });
  return { ...f, src, file };
}

let stderr: { mock: { calls: unknown[][] } };
beforeEach(() => {
  vi.stubEnv('BOTTICELLI_HUNTER', '');
  vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const stderrText = () => stderr.mock.calls.map((c: unknown[]) => String(c[0])).join('');

describe('auto-hunt refuses third-party input', () => {
  it('does not promote a sniffed candidate whose replay yields no refs', async () => {
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([]))] }, b.launchBrowser);

    const err = await t.src.search('cats', { limit: 2 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).toMatch(/^Pinterest search failed on every known endpoint: DeadSearchResource: Not found; Hunter: /);
    expect((err as Error).message).toMatch(/Hunter: the site used no resource that answers search: NewSearchResource$/);
    expect(t.calls).toContain('NewSearchResource');
    expect(fs.existsSync(t.file)).toBe(false);
    expect(b.launchBrowser).toHaveBeenCalledTimes(1);
    expect(b.seen.close).toBe(1);
  });

  it('does not hunt on a network failure', async () => {
    const b = fakeBrowser();
    const transport: Transport = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { message: 'getaddrinfo ENOTFOUND www.pinterest.com' } });
    };
    const src = createPinterestSource({ transport, registryFile: tmpFile(), endpoints: { ...DEFAULT_ENDPOINTS, search: [dead] }, launchBrowser: b.launchBrowser });

    await expect(src.search('cats')).rejects.toBeInstanceOf(NetworkError);
    expect(b.launchBrowser).not.toHaveBeenCalled();
  });

  it('does not hunt on a refused call (empty query)', async () => {
    const b = fakeBrowser();
    const t = setup({}, b.launchBrowser);
    await expect(t.src.search('   ')).rejects.toBeInstanceOf(RefusedError);
    expect(b.launchBrowser).not.toHaveBeenCalled();
  });

  it('does not hunt with a cursor: bookmarks belong to one resource', async () => {
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([pin('1')]))] }, b.launchBrowser);
    const err = await t.src.search('cats', { cursor: encodeCursor({ bm: 'bm1', skip: 0 }) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).not.toMatch(/Hunter/);
    expect(b.launchBrowser).not.toHaveBeenCalled();
  });

  it('opens only the bundled page for the capability, with no login cookies when logged out', async () => {
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([pin('1'), pin('2')]))] }, b.launchBrowser);
    await t.src.search('red cats', { limit: 2 });
    expect(b.seen.gotos).toEqual([`${ORIGIN}/search/pins/?q=red%20cats&rs=typed`]);
    expect(b.seen.cookies).toEqual([]);
  });
});

describe('auto-hunt promotes only what it replayed', () => {
  it('the learned search[0] deep-equals the candidate that was replayed', async () => {
    const t = setup({ NewSearchResource: [json(rr([pin('1'), pin('2')]))] });
    await t.src.search('cats', { limit: 2 });
    const learned = JSON.parse(fs.readFileSync(t.file, 'utf8'));
    expect(learned.search[0]).toEqual(LEARNED);
    // the replay sent exactly that template, filled
    const replayed = t.urls.find((u) => resourceName(u) === 'NewSearchResource')!;
    const data = JSON.parse(new URL(replayed).searchParams.get('data')!);
    expect(data.options).toEqual({ query: 'cats', scope: 'pins' });
    expect(new URL(replayed).searchParams.get('source_url')).toBe('/search/pins/?q=cats&rs=typed');
  });
});

describe('auto-hunt validates what a pin or a board endpoint answers', () => {
  const PIN = '777';
  const deadPin: Candidate = { ...DEFAULT_ENDPOINTS.pin![0]!, resource: 'DeadPinResource' };
  const deadBoard: Candidate = { ...DEFAULT_ENDPOINTS.board_info![0]!, resource: 'DeadBoardResource' };

  function huntFor(table: Record<string, Reply[]>) {
    const b = fakeBrowser((url) =>
      new URL(url).pathname.startsWith('/pin/')
        ? [sniffedCall('NewPinResource', 'www/pin/[id].js', `/pin/${PIN}/`, { id: PIN })]
        : [sniffedCall('NewBoardResource', 'www/[username]/[slug].js', '/ana/posters/', { username: 'ana', slug: 'posters' })]
    );
    const f = fake(table);
    const file = tmpFile();
    const src = createPinterestSource({
      transport: f.transport,
      registryFile: file,
      endpoints: { ...DEFAULT_ENDPOINTS, pin: [deadPin], board_info: [deadBoard] },
      launchBrowser: b.launchBrowser,
    });
    return { ...f, ...b, src, file };
  }

  it('a sniffed pin endpoint that answers with another pin is not promoted', async () => {
    const t = huntFor({ NewPinResource: [json(rr(pin('888')))] });
    const got = await t.src.get!(PIN).catch((e: unknown) => e);
    expect(t.calls).toContain('NewPinResource');
    expect(fs.existsSync(t.file)).toBe(false);
    expect(got).toBeInstanceOf(SourceError);
    expect((got as Error).message).toMatch(/Hunter: the site used no resource that answers pin: NewPinResource$/);
  });

  it('a sniffed pin endpoint that answers with the pin asked for is promoted', async () => {
    const t = huntFor({ NewPinResource: [json(rr(pin(PIN)))] });
    expect((await t.src.get!(PIN)).id).toBe(PIN);
    expect(JSON.parse(fs.readFileSync(t.file, 'utf8')).pin).toEqual([
      { resource: 'NewPinResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { id: '{pin}' } },
    ]);
  });

  it.each([
    ['no data', null],
    ['data with no id', { name: 'Posters' }],
    ['a list', [pin('1')]],
  ])('a sniffed board endpoint that answers with %s is not promoted', async (_n, data) => {
    const t = huntFor({ NewBoardResource: [json(rr(data))] });
    const got = await t.src.collection!('ana/posters').catch((e: unknown) => e);
    expect(t.calls).toContain('NewBoardResource');
    expect(fs.existsSync(t.file)).toBe(false);
    expect(got).toBeInstanceOf(SourceError);
    expect((got as Error).message).toMatch(/Hunter: the site used no resource that answers board_info: NewBoardResource$/);
  });

  it('a sniffed board endpoint that answers with a board is promoted', async () => {
    const t = huntFor({
      NewBoardResource: [json(rr({ id: '555', name: 'Posters', pin_count: 1 }))],
      BoardFeedResource: [json(rr([pin('1')], '-end-'))],
    });
    expect((await t.src.collection!('ana/posters')).collection.name).toBe('Posters');
    const learned = JSON.parse(fs.readFileSync(t.file, 'utf8'));
    expect(learned.board_info.map((c: Candidate) => c.resource)).toEqual(['NewBoardResource']);
  });
});

// The three 404s were recorded logged out on 2026-12-28: a resource name Pinterest does not know answers
// with no resource_response, a pin or a board that does not exist answers with Pinterest's own message.
describe('auto-hunt runs only when the endpoint itself failed', () => {
  afterEach(() => vi.useRealTimers());
  const unknownResource = () => json(fixture('unknown-resource.json'), 404);
  const pinGone = () => json(fixture('pin-not-found.json'), 404);
  const boardGone = () => json(fixture('board-not-found.json'), 404);

  function site(table: Record<string, Reply[]>) {
    const b = fakeBrowser((url) => {
      const { pathname } = new URL(url);
      const id = /^\/pin\/(\d+)\//.exec(pathname)?.[1];
      if (id) return [sniffedCall('NewPinResource', 'www/pin/[id].js', `/pin/${id}/`, { id })];
      if (pathname.startsWith('/search/')) return [sniffed(new URL(url).searchParams.get('q') ?? '')];
      const [, username, slug] = pathname.split('/');
      return [sniffedCall('NewBoardResource', 'www/[username]/[slug].js', pathname, { username, slug })];
    });
    const f = fake(table);
    const src = createPinterestSource({ transport: f.transport, registryFile: tmpFile(), launchBrowser: b.launchBrowser });
    return { ...f, ...b, src };
  }

  /** The error of a call, with the retry waits of 429 and 5xx skipped. */
  async function failure(run: () => Promise<unknown>): Promise<SourceError> {
    vi.useFakeTimers();
    const p = run().then(
      () => undefined,
      (e: unknown) => e
    );
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    const err = await p;
    expect(err).toBeInstanceOf(SourceError);
    return err as SourceError;
  }

  it('a pin that does not exist opens no browser, and a renamed resource later in the session is still repaired', async () => {
    const t = site({ PinResource: [pinGone(), unknownResource()], NewPinResource: [json(rr(pin('777')))] });
    const err = await failure(() => t.src.get!('12345'));
    expect(err.message).toBe('Pinterest pin failed on every known endpoint: PinResource: Pin not found.');
    expect(err.status).toBe(404);
    expect(t.launchBrowser).not.toHaveBeenCalled();

    expect((await t.src.get!('777')).id).toBe('777');
    expect(t.launchBrowser).toHaveBeenCalledTimes(1);
  });

  it('a board that does not exist opens no browser, and a renamed resource later is still repaired', async () => {
    const t = site({
      BoardResource: [boardGone(), unknownResource()],
      NewBoardResource: [json(rr({ id: '555', name: 'Posters', pin_count: 1 }))],
      BoardFeedResource: [json(rr([pin('1')], '-end-'))],
    });
    const err = await failure(() => t.src.collection!('ana/typo'));
    expect(err.message).toMatch(/BoardResource: Board not found\.$/);
    expect(t.launchBrowser).not.toHaveBeenCalled();

    expect((await t.src.collection!('ana/posters')).collection.name).toBe('Posters');
    expect(t.launchBrowser).toHaveBeenCalledTimes(1);
  });

  it.each([429, 500, 503])('HTTP %i opens no browser, and the hunt is still there for a real change', async (status) => {
    const busy = json({}, status);
    const t = site({ BaseSearchResource: [busy, busy, busy, unknownResource()], NewSearchResource: [json(rr([pin('1')]))] });
    const err = await failure(() => t.src.search('cats'));
    expect(err.message).toBe(`Pinterest search failed on every known endpoint: BaseSearchResource: HTTP ${status}`);
    expect(t.launchBrowser).not.toHaveBeenCalled();

    expect((await t.src.search('dogs')).refs).toHaveLength(1);
    expect(t.launchBrowser).toHaveBeenCalledTimes(1);
  });

  it('a rate limit opens no browser when the login-only fallback refuses after it', async () => {
    const t = site({
      RelatedPinFeedResource: [json({}, 429)],
      RelatedModulesResource: [json(fixture('related-modules-login-required.json'), 412)],
    });
    const err = await failure(() => t.src.related!('777'));
    expect(err.message).toMatch(/RelatedPinFeedResource: HTTP 429; RelatedModulesResource: Login required\.$/);
    expect(t.launchBrowser).not.toHaveBeenCalled();
  });

  it.each([401, 412])('a server error opens no browser when the login-only fallback refuses with %i after it, and the hunt is not used up', async (refusal) => {
    const table: Record<string, Reply[]> = {
      RelatedPinFeedResource: [json({}, 503)],
      RelatedModulesResource: [json(fixture('related-modules-login-required.json'), refusal)],
    };
    const t = site(table);
    const err = await failure(() => t.src.related!('777'));
    expect(err.message).toMatch(/RelatedPinFeedResource: HTTP 503; RelatedModulesResource: Login required\.$/);
    expect(t.launchBrowser).not.toHaveBeenCalled();

    // the endpoint really moves later: the hunt is still there
    table.RelatedPinFeedResource = [unknownResource()];
    await failure(() => t.src.related!('777'));
    expect(t.launchBrowser).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the shape Pinterest answers for an unknown resource', unknownResource],
    ['a 404 with no body to read', () => new Response('gone', { status: 404 })],
    ['a 404 with another message', notFound],
  ])('%s is repaired', async (_n, reply) => {
    const t = site({ PinResource: [reply()], NewPinResource: [json(rr(pin('777')))] });
    expect((await t.src.get!('777')).id).toBe('777');
    expect(t.launchBrowser).toHaveBeenCalledTimes(1);
  });
});

describe('auto-hunt recovers', () => {
  it('a dead search recovers in one call and returns refs', async () => {
    const t = setup({ NewSearchResource: [json(rr([pin('1'), pin('2')]))] });
    const page = await t.src.search('cats', { limit: 2 });
    expect(page.refs.map((r) => r.id)).toEqual(['1', '2']);
    expect(t.calls[0]).toBe('DeadSearchResource');
    expect(stderrText()).toContain('[botticelli] Hunter: search now uses NewSearchResource');
  });

  it('hunts once per capability per process', async () => {
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([]))] }, b.launchBrowser);
    const first = await t.src.search('cats').catch((e: unknown) => e);
    const second = await t.src.search('dogs').catch((e: unknown) => e);
    expect(first).toBeInstanceOf(SourceError);
    expect(second).toBeInstanceOf(SourceError);
    expect((second as Error).message).not.toMatch(/Hunter/);
    expect(b.launchBrowser).toHaveBeenCalledTimes(1);
  });

  it('BOTTICELLI_HUNTER=off: no launch, the original error', async () => {
    vi.stubEnv('BOTTICELLI_HUNTER', 'off');
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([pin('1')]))] }, b.launchBrowser);
    const err = await t.src.search('cats').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).toBe('Pinterest search failed on every known endpoint: DeadSearchResource: Not found');
    expect(b.launchBrowser).not.toHaveBeenCalled();
  });

  it('a missing browser ends in an error that says how to install one', async () => {
    const launchBrowser = vi.fn<LaunchBrowser>(async () => {
      throw new Error("Executable doesn't exist");
    });
    const t = setup({ NewSearchResource: [json(rr([pin('1')]))] }, launchBrowser);
    const err = await t.src.search('cats').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as Error).message).toContain('install Google Chrome');
    expect(stderrText()).toContain('[botticelli] Hunter: search: no browser for the Hunter');
  });
});

describe('auto-hunt shares one hunt among concurrent callers', () => {
  it('three concurrent searches during the first hunt all recover, each with its own query', async () => {
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([pin('1')]))] }, b.launchBrowser);
    const pages = await Promise.all([t.src.search('cats'), t.src.search('dogs'), t.src.search('birds')]);
    expect(pages.every((p) => p.refs.length === 1)).toBe(true);
    expect(b.launchBrowser).toHaveBeenCalledTimes(1);
    const replays = t.urls.filter((u) => resourceName(u) === 'NewSearchResource').map((u) => new URL(u).searchParams.get('source_url'));
    for (const q of ['cats', 'dogs', 'birds']) expect(replays).toContain(`/search/pins/?q=${q}&rs=typed`);
  });

  it('a call after the shared hunt failed does not hunt again', async () => {
    const b = fakeBrowser();
    const t = setup({ NewSearchResource: [json(rr([]))] }, b.launchBrowser);
    const both = await Promise.allSettled([t.src.search('cats'), t.src.search('dogs')]);
    for (const r of both) expect((r as PromiseRejectedResult).reason.message).toMatch(/Hunter/);
    const later = await t.src.search('birds').catch((e: unknown) => e);
    expect((later as Error).message).not.toMatch(/Hunter/);
    expect(b.launchBrowser).toHaveBeenCalledTimes(1);
  });
});

describe('auto-hunt validation replays never drop the login', () => {
  it('a 403 on a sniffed candidate while logged in keeps the login for the next calls', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-hunt-login-'));
    const cookieFile = path.join(dir, 'pinterest.cookie');
    fs.writeFileSync(cookieFile, '_pinterest_sess=SECRET-SESS; csrftoken=SECRET-CSRF');
    fs.chmodSync(cookieFile, 0o600);
    const cookies: (string | null)[] = [];
    const transport: Transport = async (url, init) => {
      cookies.push(new Headers(init?.headers).get('cookie'));
      if (resourceName(url) === 'NewSearchResource') {
        return json({ resource_response: { error: { message: 'forbidden', http_status: 403 } } }, 403);
      }
      return notFound();
    };
    const src = createPinterestSource({
      transport,
      registryFile: tmpFile(),
      cookieFile,
      endpoints: { ...DEFAULT_ENDPOINTS, search: [dead] },
      launchBrowser: fakeBrowser().launchBrowser,
    });
    const err = await src.search('cats').catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Hunter/);
    expect(src.capabilities().visualSearch).toBe(true);
    cookies.length = 0;
    await src.search('dogs').catch(() => {});
    expect(cookies[0]).toContain('_pinterest_sess=');
    expect(String((err as Error).message)).not.toContain('SECRET');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
