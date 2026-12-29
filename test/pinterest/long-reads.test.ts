// Long reads, offline: what a call keeps when a later page fails, when it stops paging, how long it
// waits when Pinterest asks it to, and what a cancel does at each step.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError, SourceError } from '../../src/core/errors.js';
import type { Page, Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import type { HuntBrowser, HuntResponse } from '../../src/sources/pinterest/hunter.js';
import { DEFAULT_ENDPOINTS } from '../../src/sources/pinterest/registry.js';
import { decodeCursor, img, json, resourceName, rr, sentOptions, tmpFile } from './helpers.js';

beforeEach(() => {
  vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const pin = (id: string, over: Record<string, unknown> = {}) => ({ type: 'pin', id, images: { orig: img(`h${id}`) }, ...over });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => pin(String(from + i)));
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
const dropped = (): never => {
  throw Object.assign(new TypeError('fetch failed'), { cause: { message: 'other side closed' } });
};

/** `answer` gets the resource, the bookmark ('' for the first page) and how often that page was asked for. */
function feed(answer: (name: string, bookmark: string, n: number) => Response) {
  const calls: string[] = [];
  const asked = new Map<string, number>();
  const transport: Transport = async (url) => {
    const name = resourceName(url);
    const bookmark = (sentOptions(url).bookmarks?.[0] as string | undefined) ?? '';
    const key = `${name}:${bookmark}`;
    calls.push(key);
    asked.set(key, (asked.get(key) ?? 0) + 1);
    return answer(name, bookmark, asked.get(key)!);
  };
  return { calls, src: createPinterestSource({ transport, registryFile: tmpFile() }) };
}

/** Runs a call with every wait skipped; gives what it returned or threw, and how long it waited. */
async function settle<T>(run: () => Promise<T>): Promise<{ value?: T; error?: unknown; waited: number }> {
  const started = Date.now();
  let waited = 0;
  const p = run().then(
    (value) => ({ value }),
    (error: unknown) => ({ error })
  );
  void p.then(() => {
    waited = Date.now() - started;
  });
  await vi.runAllTimersAsync();
  return { ...(await p), waited };
}
const refIds = (page?: Page) => page?.refs.map((r) => r.id);

describe('a page that fails late in a call', () => {
  const failures: [string, () => Response][] = [
    ['a dropped connection', dropped],
    ['a rate limit', () => json({}, 429)],
  ];

  it.each(failures)('%s on page 3 keeps pages 1 and 2, and next resumes at page 3', async (_n, fail) => {
    let broken = true;
    const f = feed((_name, bm) => {
      if (bm === '') return json(rr(range(1, 25), 'b1'));
      if (bm === 'b1') return json(rr(range(26, 50), 'b2'));
      return broken ? fail() : json(rr(range(51, 60), '-end-'));
    });
    const first = await settle(() => f.src.search('cats', { limit: 60 }));
    expect(refIds(first.value)).toEqual(ids(1, 50));
    expect(decodeCursor(first.value?.next)).toEqual({ r: 'BaseSearchResource', bm: 'b2', skip: 0 });
    expect(first.value?.partial).toBe(true);

    broken = false;
    const second = await settle(() => f.src.search('cats', { limit: 60, cursor: first.value?.next }));
    expect(refIds(second.value)).toEqual(ids(51, 60));
    expect(second.value).not.toHaveProperty('partial');
    expect(second.value?.next).toBeUndefined();
  });

  it.each(failures)('%s before anything was read is still the error of the call', async (_n, fail) => {
    const f = feed(() => fail());
    const { error } = await settle(() => f.src.search('cats', { limit: 60 }));
    expect(error instanceof NetworkError || error instanceof SourceError).toBe(true);
  });

  it.each(failures)('%s on a precautionary re-read keeps the page already read', async (_n, fail) => {
    const f = feed((name, _bm, n) => {
      if (name === 'BoardResource') return json(rr({ id: '555', name: 'B', pin_count: 30 }));
      return n === 1 ? json(rr(range(1, 20), '-end-')) : fail();
    });
    const { value } = await settle(() => f.src.collection!('u/b', { limit: 30 }));
    expect(refIds(value)).toEqual(ids(1, 20));
    expect(value?.next).toBeUndefined();
  });

  it.each(failures)('%s on the re-read of a later page that only repeated: next resumes at that page', async (_n, fail) => {
    let broken = true;
    const f = feed((_name, bm, n) => {
      if (bm === '') return json(rr(range(1, 25), 'b1'));
      if (!broken) return json(rr(range(26, 50), '-end-'));
      return n === 1 ? json(rr(range(1, 25), '-end-')) : fail();
    });
    const first = await settle(() => f.src.search('cats', { limit: 50 }));
    expect(refIds(first.value)).toEqual(ids(1, 25));
    expect(first.value?.partial).toBe(true);
    expect(decodeCursor(first.value?.next)).toEqual({ r: 'BaseSearchResource', bm: 'b1', skip: 0 });

    broken = false;
    const second = await settle(() => f.src.search('cats', { limit: 25, cursor: first.value?.next }));
    expect(refIds(second.value)).toEqual(ids(26, 50));
  });

  it('a board says the same when the re-read of an empty later page fails', async () => {
    const f = feed((name, bm, n) => {
      if (name === 'BoardResource') return json(rr({ id: '555', name: 'B', pin_count: 500 }));
      if (bm === '') return json(rr(range(1, 25), 'b1'));
      return n === 1 ? json(rr([], '-end-')) : json({}, 429);
    });
    const { value } = await settle(() => f.src.collection!('u/b', { limit: 50 }));
    expect(refIds(value)).toEqual(ids(1, 25));
    expect(value?.partial).toBe(true);
    expect(decodeCursor(value?.next)).toEqual({ r: 'BoardFeedResource', bm: 'b1', skip: 0 });
  });

  it('a first page whose pins the media filter drops still stands when its re-read fails', async () => {
    const f = feed((name, _bm, n) => {
      if (name === 'BoardResource') return json(rr({ id: '555', name: 'B', pin_count: 30 }));
      return n === 1 ? json(rr(range(1, 20), '-end-')) : json({}, 429);
    });
    const { value } = await settle(() => f.src.collection!('u/b', { limit: 30, media: 'video' }));
    expect(value?.refs).toEqual([]);
  });
});

describe('a feed that repeats itself', () => {
  it('the walk ends after two pages in a row with nothing new, and next goes on from there', async () => {
    let n = 0;
    const f = feed(() => json(rr(range(1, 25), `b${++n}`)));
    const { value, waited } = await settle(() => f.src.search('cats', { limit: 50 }));
    expect(refIds(value)).toEqual(ids(1, 25));
    // page 1, then two pages read four times each
    expect(f.calls).toHaveLength(9);
    expect(waited).toBe(3600);
    expect(decodeCursor(value?.next)).toEqual({ r: 'BaseSearchResource', bm: 'b9', skip: 0 });
  });

  it('is noticed under a media filter that leaves nothing of it', async () => {
    let n = 0;
    const f = feed(() => json(rr(range(1, 25), `b${++n}`)));
    const { value } = await settle(() => f.src.search('cats', { limit: 50, media: 'video' }));
    expect(value?.refs).toEqual([]);
    expect(value?.next).toBeDefined();
    expect(f.calls).toHaveLength(3);
  });

  it('one repeated page between new ones does not end the walk', async () => {
    const pages: Record<string, Response> = {
      '': json(rr(range(1, 5), 'b1')),
      b1: json(rr(range(1, 5), 'b2')),
      b2: json(rr(range(6, 10), 'b3')),
      b3: json(rr(range(6, 10), 'b4')),
      b4: json(rr(range(11, 15), '-end-')),
    };
    const f = feed((_name, bm) => pages[bm]!.clone());
    const { value } = await settle(() => f.src.search('cats', { limit: 50 }));
    expect(refIds(value)).toEqual(ids(1, 15));
  });

  it('pages of new pins that a media filter drops are not repeats: the walk reads its 12 pages', async () => {
    let n = 0;
    const f = feed(() => json(rr(range(++n * 100, n * 100 + 4), `b${n}`)));
    const { value } = await settle(() => f.src.search('cats', { limit: 50, media: 'video' }));
    expect(f.calls).toHaveLength(12);
    expect(value?.next).toBeDefined();
  });
});

describe('a rate limit that says how long to wait', () => {
  const busy = (retryAfter: string) => new Response('{}', { status: 429, headers: { 'retry-after': retryAfter } });
  const ok = () => json(rr([pin('1')], '-end-'));

  it.each([
    ['seconds', () => '7'],
    ['a date', () => new Date(Date.now() + 7000).toUTCString()],
  ])('a short wait given as %s is honoured, then the call goes on', async (_n, header) => {
    vi.setSystemTime(Date.UTC(2027, 0, 1));
    const f = feed((_name, _bm, n) => (n === 1 ? busy(header()) : ok()));
    const { value, waited } = await settle(() => f.src.search('cats', { limit: 1 }));
    expect(refIds(value)).toEqual(['1']);
    expect(waited).toBe(7000);
  });

  it.each(['0', '-3', 'soon', ''])('a Retry-After of "%s" leaves the usual 1 s wait', async (header) => {
    const f = feed((_name, _bm, n) => (n === 1 ? busy(header) : ok()));
    const { waited } = await settle(() => f.src.search('cats', { limit: 1 }));
    expect(waited).toBe(1000);
  });

  it.each([
    ['90', '90 s'],
    ['600', '10 minutes'],
    ['18000', '5 hours'],
    ['99999999999999999999', 'more than a day'],
  ])('a wait of %s s fails at once and says how long', async (header, text) => {
    const f = feed(() => busy(header));
    const { error, waited } = await settle(() => f.src.search('cats', { limit: 1 }));
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).status).toBe(429);
    expect((error as Error).message).toBe(
      `Pinterest search failed on every known endpoint: BaseSearchResource: HTTP 429 (Pinterest asks to wait ${text} before the next request)`
    );
    expect(f.calls).toHaveLength(1);
    expect(waited).toBe(0);
  });

  it('downloads and short links say it too', async () => {
    const src = createPinterestSource({ transport: async () => busy('600'), registryFile: tmpFile() });
    for (const run of [() => src.fetchImage('https://i.pinimg.com/avatars/x.jpg', 'thumb'), () => src.get!('https://pin.it/abc')]) {
      const { error } = await settle<unknown>(run);
      expect(error).toBeInstanceOf(SourceError);
      expect((error as Error).message).toContain('HTTP 429 (Pinterest asks to wait 10 minutes before the next request)');
    }
  });
});

describe('a cancelled call', () => {
  const PIN = '777';
  const reason = new Error('the user pressed Esc');
  /** One answer for every resource, so every call works when it is not cancelled. */
  const site = (name: string): Response => {
    if (name === 'BoardResource') return json(rr({ id: '555', name: 'B', pin_count: 3 }));
    if (name === 'PinResource') return json(rr(pin(PIN)));
    return json(rr(range(1, 3), 'more'));
  };
  type Src = ReturnType<typeof createPinterestSource>;
  const reads: [string, (s: Src, signal: AbortSignal) => Promise<unknown>][] = [
    ['search', (s, signal) => s.search('cats', { limit: 9, signal })],
    ['related', (s, signal) => s.related!(PIN, { limit: 9, signal })],
    ['related from a short link', (s, signal) => s.related!('https://pin.it/abc', { limit: 9, signal })],
    ['collection', (s, signal) => s.collection!('u/b', { limit: 9, signal })],
    ['get', (s, signal) => s.get!(PIN, { signal })],
    ['health', (s, signal) => s.health!({ signal })],
    ['fetchImage', (s, signal) => s.fetchImage('https://i.pinimg.com/originals/aa/bb/cc/x.jpg', 'thumb', { signal })],
    ['fetchVideo', (s, signal) => s.fetchVideo('https://v1.pinimg.com/videos/x_720w.cmfv', { signal })],
  ];

  it.each(reads)('%s: cancelled before it starts, it makes no request and rejects with the reason', async (_n, run) => {
    const calls: string[] = [];
    const src = createPinterestSource({
      transport: async (url) => {
        calls.push(url);
        return site(resourceName(url));
      },
      registryFile: tmpFile(),
    });
    const { error } = await settle(() => run(src, AbortSignal.abort(reason)));
    expect(error).toBe(reason);
    expect(calls).toEqual([]);
  });

  it.each(reads)('%s: cancelled while a request hangs, it ends at once and starts nothing else', async (_n, run) => {
    const calls: string[] = [];
    const signals: (AbortSignal | null | undefined)[] = [];
    const ctl = new AbortController();
    const src = createPinterestSource({
      transport: (url, init) => {
        calls.push(url);
        signals.push(init?.signal);
        return new Promise<Response>(() => {}); // ignores the signal, as a badly behaved transport would
      },
      registryFile: tmpFile(),
    });
    setTimeout(() => ctl.abort(reason), 50);
    const { error, waited } = await settle(() => run(src, ctl.signal));
    expect(error).toBe(reason);
    expect(waited).toBe(50);
    expect(calls).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it('visualSearch honours it too', async () => {
    vi.useRealTimers(); // the cookie file is read with real I/O
    vi.stubEnv('BOTTICELLI_TIMEOUT_MS', '500');
    const file = tmpFile('pinterest.cookie');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '_pinterest_sess=FAKE', { mode: 0o600 });
    const ctl = new AbortController();
    const calls: string[] = [];
    const src = createPinterestSource({
      transport: (url) => {
        calls.push(url);
        ctl.abort(reason);
        return new Promise<Response>(() => {});
      },
      registryFile: tmpFile(),
      cookieFile: file,
    });
    await expect(src.visualSearch!(PIN, { signal: ctl.signal })).rejects.toBe(reason);
    expect(calls).toHaveLength(1);
    expect(src.capabilities().visualSearch).toBe(true);
  });

  it('a body that stops half way ends with the cancel, not as a network failure', async () => {
    const ctl = new AbortController();
    const src = createPinterestSource({
      transport: async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array([1])) }), { headers: { 'content-type': 'image/jpeg' } }),
      registryFile: tmpFile(),
    });
    setTimeout(() => ctl.abort(reason), 50);
    const { error, waited } = await settle(() => src.fetchImage('https://i.pinimg.com/avatars/x.jpg', 'thumb', { signal: ctl.signal }));
    expect(error).toBe(reason);
    expect(waited).toBe(50);
  });

  it.each([
    ['the wait before a retry', () => json({}, 503), 500, 1],
    ['the wait before a re-read', (_n: string, bm: string) => json(rr(range(1, 3), bm === '' ? 'b1' : 'b2')), 200, 2],
  ])('ends %s, and gives no partial page', async (_n, answer, at, requests) => {
    const ctl = new AbortController();
    const f = feed(answer);
    setTimeout(() => ctl.abort(reason), at);
    const { error, waited } = await settle(() => f.src.search('cats', { limit: 9, signal: ctl.signal }));
    expect(error).toBe(reason);
    expect(waited).toBe(at);
    expect(f.calls).toHaveLength(requests);
  });

  it('between pages: no further page is asked for', async () => {
    const ctl = new AbortController();
    const f = feed((_name, bm) => {
      if (bm === 'b1') ctl.abort(reason);
      return json(bm === '' ? rr(range(1, 3), 'b1') : rr(range(4, 6), 'b2'));
    });
    const { error } = await settle(() => f.src.search('cats', { limit: 90, signal: ctl.signal }));
    expect(error).toBe(reason);
    expect(f.calls).toHaveLength(2);
  });

  it.each([
    ['our own error class', new SourceError('pinterest', 'cancelled', 404)],
    ['a network error', new NetworkError('x', 'cancelled')],
  ])('a reason that is %s is not taken for a failed endpoint: no failover, no promotion, no hunt', async (_n, why) => {
    vi.stubEnv('BOTTICELLI_HUNTER', '');
    const ctl = new AbortController();
    const calls: string[] = [];
    const file = tmpFile();
    const launchBrowser = vi.fn(async (): Promise<HuntBrowser> => {
      throw new Error('no browser');
    });
    const src = createPinterestSource({
      transport: async (url) => {
        calls.push(resourceName(url));
        ctl.abort(why);
        return json({}, 404);
      },
      registryFile: file,
      launchBrowser,
    });
    const { error } = await settle(() => src.related!(PIN, { signal: ctl.signal }));
    expect(error).toBe(why);
    expect(calls).toEqual(['RelatedPinFeedResource']);
    expect(launchBrowser).not.toHaveBeenCalled();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('a caller that cancels leaves the shared hunt running for the others', async () => {
    vi.stubEnv('BOTTICELLI_HUNTER', '');
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const sniffed = (query: string): HuntResponse => {
      const url = `https://www.pinterest.com/resource/NewSearchResource/get/?source_url=${encodeURIComponent(`/search/pins/?q=${query}&rs=typed`)}&data=${encodeURIComponent(JSON.stringify({ options: { query, scope: 'pins' } }))}`;
      return { url: () => url, text: async () => 'pinimg', request: () => ({ url: () => url, headers: () => ({ 'x-pinterest-pws-handler': 'www/search/[scope].js' }) }) };
    };
    let closed = 0;
    const launchBrowser = vi.fn(async (): Promise<HuntBrowser> => ({
      newContext: async () => ({
        addCookies: async () => {},
        newPage: async () => {
          let tell: (r: HuntResponse) => void = () => {};
          return {
            on: (_e: string, fn: (r: HuntResponse) => void) => {
              tell = fn;
            },
            goto: async (page: string) => {
              await new Promise((r) => setTimeout(r, 1000)); // the site takes a second
              tell(sniffed(new URL(page).searchParams.get('q')!));
              return null;
            },
            waitForTimeout: async () => {},
            mouse: { wheel: async () => {} },
          };
        },
      }),
      close: async () => {
        closed++;
      },
    }));
    const src = createPinterestSource({
      transport: async (url) => (resourceName(url) === 'NewSearchResource' ? json(rr([pin('1')], '-end-')) : json({}, 404)),
      registryFile: tmpFile(),
      endpoints: { ...DEFAULT_ENDPOINTS, search: [{ ...DEFAULT_ENDPOINTS.search![0]!, resource: 'DeadSearchResource' }] },
      launchBrowser,
    });
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(reason), 300);
    const [gone, stays] = await Promise.all([
      settle(() => src.search('cats', { signal: ctl.signal })),
      settle(() => src.search('dogs')),
    ]);
    expect(gone.error).toBe(reason);
    expect(gone.waited).toBe(300);
    expect(stays.error).toBeUndefined();
    expect(refIds(stays.value)).toEqual(['1']);
    expect(launchBrowser).toHaveBeenCalledTimes(1);
    expect(closed).toBe(1);
    vi.restoreAllMocks();
  });
});
