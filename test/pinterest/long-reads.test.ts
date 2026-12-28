// Long reads, offline: what a call keeps when a later page fails, when it stops paging, how long it
// waits when Pinterest asks it to, and what a cancel does at each step.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError, SourceError } from '../../src/core/errors.js';
import type { Page, Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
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

    broken = false;
    const second = await settle(() => f.src.search('cats', { limit: 60, cursor: first.value?.next }));
    expect(refIds(second.value)).toEqual(ids(51, 60));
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
