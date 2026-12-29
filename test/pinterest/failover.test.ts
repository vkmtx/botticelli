// Endpoint failover and paging, offline: a fake transport replays real Pinterest responses
// recorded on 2026-12-02, when RelatedModulesResource started answering "Login required" to
// logged-out clients while RelatedPinFeedResource kept working.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapabilityError, NetworkError, RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { createRegistry, DEFAULT_ENDPOINTS, type Candidate } from '../../src/sources/pinterest/registry.js';
import { decodeCursor, encodeCursor, fixture, img, json, resourceName, rr, sentOptions, tmpFile } from './helpers.js';

const OLD = DEFAULT_ENDPOINTS.related!.find((c) => c.resource === 'RelatedModulesResource')!;
const NEW = DEFAULT_ENDPOINTS.related!.find((c) => c.resource === 'RelatedPinFeedResource')!;
const PIN_ID = '1128714725389331478';

const pin = (id: string, hash = id, over: Record<string, unknown> = {}) => ({ type: 'pin', id, images: { orig: img(hash) }, ...over });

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
    if (!list) return json({ resource_response: { error: { message: 'Not found' } } }, 404);
    const i = Math.min(counts[name] ?? 0, list.length - 1);
    counts[name] = (counts[name] ?? 0) + 1;
    const r = list[i]!;
    if (typeof r === 'function') return r(url);
    // A fresh Response every time: cancelling a cloned (tee'd) body would wait for its twin.
    return new Response(await r.clone().text(), { status: r.status, headers: r.headers });
  };
  return { transport, calls, urls };
}

const loginRequired = () => json(fixture('related-modules-login-required.json'), 412);
const relatedFeed = () => json(fixture('related-pin-feed.json'));
const source = (transport: Transport, file = tmpFile()) => ({
  src: createPinterestSource({ transport, registryFile: file }),
  file,
});

/** Writes a learned file so the given candidates are tried before the bundled ones. */
function learned(table: Record<string, Candidate[]>) {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(table));
  return file;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('capabilities', () => {
  it('reports what pinterest can do: visualSearch is off without a cookie file', () => {
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
    const { src } = source(fake({}).transport);
    expect(src.id).toBe('pinterest');
    expect(src.capabilities()).toEqual({ search: true, related: true, collection: true, get: true, visualSearch: false });
  });
});

describe('failover', () => {
  it('when the first endpoint needs login, related refs come from the next one and it is promoted', async () => {
    const f = fake({ RelatedModulesResource: [loginRequired()], RelatedPinFeedResource: [relatedFeed()] });
    const file = learned({ related: [OLD] });
    const { src } = source(f.transport, file);

    const page = await src.related!(`https://www.pinterest.com/pin/${PIN_ID}/`, { limit: 10 });

    expect(page.refs).toHaveLength(10);
    expect(f.calls.slice(0, 2)).toEqual(['RelatedModulesResource', 'RelatedPinFeedResource']);
    expect(createRegistry({ file }).candidates('related')[0]!.resource).toBe('RelatedPinFeedResource');
  });

  it('the request carries the pin id in the shape the chosen endpoint expects', async () => {
    const f = fake({ RelatedPinFeedResource: [relatedFeed()] });
    const { src } = source(f.transport);
    await src.related!(PIN_ID, { limit: 5 });
    expect(sentOptions(f.urls[0]!).pin).toBe(PIN_ID);
  });

  it('when every endpoint fails, the error names each one that was tried', async () => {
    const f = fake({ RelatedModulesResource: [loginRequired()] });
    const { src } = source(f.transport);
    const err = await src.related!(PIN_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as SourceError).message).toMatch(/RelatedPinFeedResource: Not found/);
    expect((err as SourceError).message).toMatch(/RelatedModulesResource: Login required/);
    expect((err as SourceError).status).toBe(412);
  });

  it('a working first choice is not rewritten to disk', async () => {
    const f = fake({ RelatedPinFeedResource: [relatedFeed()] });
    const { src, file } = source(f.transport);
    await src.related!(PIN_ID, { limit: 5 });
    expect(fs.existsSync(file)).toBe(false);
  });

  const pinData = { ...pin(PIN_ID, 'x'), title: 'Onboarding screens' };
  const boardData = { id: '555', name: 'App design', pin_count: 12, owner: { username: 'awsmd_com' } };

  it('pin details also fail over to the next registered endpoint', async () => {
    const moved: Candidate = { resource: 'MovedPinResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { id: '{pin}' } };
    const f = fake({ PinResource: [json(rr(pinData))] });
    const file = learned({ pin: [moved] });
    const { src } = source(f.transport, file);

    const ref = await src.get!(PIN_ID);

    expect(ref.title).toBe('Onboarding screens');
    expect(f.calls).toEqual(['MovedPinResource', 'PinResource']);
    expect(createRegistry({ file }).candidates('pin')[0]!.resource).toBe('PinResource');
  });

  it('get moves on when an endpoint answers with no pin', async () => {
    const hollow: Candidate = { resource: 'HollowPinResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { id: '{pin}' } };
    const f = fake({ HollowPinResource: [json(rr(null))], PinResource: [json(rr(pinData))] });
    const { src } = source(f.transport, learned({ pin: [hollow] }));
    expect((await src.get!(PIN_ID)).id).toBe(PIN_ID);
    expect(f.calls).toEqual(['HollowPinResource', 'PinResource']);
  });

  it('board metadata fails over too before the board feed is read', async () => {
    const moved: Candidate = { resource: 'MovedBoardResource', handler: 'www/[username]/[slug].js', sourceUrl: '{board_path}', options: { username: '{username}', slug: '{slug}' } };
    const f = fake({ BoardResource: [json(rr(boardData))], BoardFeedResource: [json(rr([pinData], '-end-'))] });
    const { src } = source(f.transport, learned({ board_info: [moved] }));

    const page = await src.collection!('awsmd_com/app-design', { limit: 5 });

    expect(page.collection.name).toBe('App design');
    expect(page.refs).toHaveLength(1);
    expect(f.calls.slice(0, 2)).toEqual(['MovedBoardResource', 'BoardResource']);
  });
});

describe('promotion needs a usable answer', () => {
  /** Runs a call with the waits between retries skipped. */
  async function skipWaits<T>(run: () => Promise<T>): Promise<T> {
    vi.useFakeTimers();
    const p = run();
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    return p;
  }

  it.each([429, 503])('an empty fallback is not promoted over an endpoint that answered %i for a moment', async (status) => {
    const busy = json({}, status);
    const f = fake({ RelatedPinFeedResource: [busy, busy, busy, relatedFeed()], RelatedModulesResource: [json(rr([]))] });
    const { src, file } = source(f.transport);

    expect((await skipWaits(() => src.related!(PIN_ID, { limit: 5 }))).refs).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);

    // the first endpoint is back, for this source and for one started later on the same file
    expect((await src.related!(PIN_ID, { limit: 5 })).refs).toHaveLength(5);
    const later = createPinterestSource({ transport: f.transport, registryFile: file });
    expect((await later.related!(PIN_ID, { limit: 5 })).refs).toHaveLength(5);
  });

  it('a fallback that brings refs is still promoted', async () => {
    const busy = json({}, 503);
    const f = fake({ RelatedPinFeedResource: [busy], RelatedModulesResource: [relatedFeed()] });
    const { src, file } = source(f.transport);
    expect((await skipWaits(() => src.related!(PIN_ID, { limit: 5 }))).refs).toHaveLength(5);
    expect(createRegistry({ file }).candidates('related')[0]!.resource).toBe('RelatedModulesResource');
  });

  it('a search that finds nothing is an empty page, not an error', async () => {
    const f = fake({ BaseSearchResource: [json(rr([], '-end-'))] });
    const { src, file } = source(f.transport);
    expect(await src.search('zzqx')).toEqual({ refs: [] });
    expect(f.calls).toEqual(['BaseSearchResource']);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('a cursor stays with the endpoint that issued it', () => {
  /** Two related endpoints with a page 2 of their own; the first one refuses the pin `2`. */
  function twoFeeds() {
    const gone = () => json({ resource_response: { error: { message: 'gone' } } }, 404);
    const first = (url: string) => {
      const o = sentOptions(url);
      if (o.pin === '2') return gone();
      return json(o.bookmarks?.[0] === 'A2' ? rr([pin('100'), pin('101')], '-end-') : rr([pin('10'), pin('11')], 'A2'));
    };
    const second = (url: string) => json(sentOptions(url).bookmarks ? rr([pin('500'), pin('501')], '-end-') : rr([pin('50'), pin('51')], 'B2'));
    return fake({ RelatedPinFeedResource: [first], RelatedModulesResource: [second] });
  }

  it('page 2 goes to the endpoint of page 1 after another call promoted a different one', async () => {
    const f = twoFeeds();
    const { src, file } = source(f.transport);
    const one = await src.related!('1', { limit: 2 });
    await src.related!('2', { limit: 2 });
    expect(createRegistry({ file }).candidates('related')[0]!.resource).toBe('RelatedModulesResource');

    f.calls.length = 0;
    const two = await src.related!('1', { limit: 2, cursor: one.next });
    expect(two.refs.map((r) => r.id)).toEqual(['100', '101']);
    expect(f.calls).toEqual(['RelatedPinFeedResource']);
  });

  it('a cursor from before cursors named their endpoint still goes to the first one', async () => {
    const f = twoFeeds();
    const { src } = source(f.transport);
    const page = await src.related!('1', { limit: 2, cursor: encodeCursor({ bm: 'A2', skip: 0 }) });
    expect(page.refs.map((r) => r.id)).toEqual(['100', '101']);
    expect(f.calls).toEqual(['RelatedPinFeedResource']);
  });

  it('a cursor of an endpoint that is not registered is refused before any request, with what to do', async () => {
    const f = twoFeeds();
    const { src } = source(f.transport);
    const err = await src.related!('1', { cursor: encodeCursor({ r: 'RetiredResource', bm: 'x', skip: 0 }) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as Error).message).toBe('This cursor comes from an endpoint that Pinterest related does not use now. Run the call again without the cursor.');
    expect(f.calls).toEqual([]);
  });
});

/** A source whose learned file puts a dead candidate first, so every call must fail over. */
function withDead(table: Record<string, Reply[]>) {
  const dead: Candidate = { resource: 'DeadFeedResource', handler: 'www/search/[scope].js', sourceUrl: '/search/pins/?q={query_uri}', options: { query: '{query}' } };
  const file = learned({ search: [dead] });
  const f = fake({ ...table });
  return { ...f, src: createPinterestSource({ transport: f.transport, registryFile: file }), file };
}

describe('review minors', () => {
  // 1
  it('a network failure throws NetworkError at once and does not try the next candidate', async () => {
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(resourceName(url));
      throw Object.assign(new TypeError('fetch failed'), { cause: { message: 'getaddrinfo ENOTFOUND www.pinterest.com' } });
    };
    const src = createPinterestSource({ transport, registryFile: learned({ related: [OLD, NEW] }) });

    const err = await src.related!(PIN_ID).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NetworkError);
    expect((err as NetworkError).host).toBe('www.pinterest.com');
    expect((err as Error).message).toMatch(/ENOTFOUND/);
    expect(calls).toHaveLength(1);
  });

  // 2
  it('with a cursor only the first candidate is used, because bookmarks belong to one resource', async () => {
    const t = withDead({ DeadFeedResource: [json({ resource_response: { error: { message: 'gone' } } }, 404)], BaseSearchResource: [json(rr([pin('1')], 'bm2'))] });
    const err = await t.src.search('cats', { cursor: encodeCursor({ bm: 'bm1', skip: 0 }) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(t.calls).toEqual(['DeadFeedResource']);
  });

  it('without a cursor the same failure fails over to the next candidate', async () => {
    const t = withDead({ DeadFeedResource: [json({ resource_response: { error: { message: 'gone' } } }, 404)], BaseSearchResource: [json(rr([pin('1')], '-end-'))] });
    const page = await t.src.search('cats', { limit: 1 });
    expect(page.refs).toHaveLength(1);
    expect(t.calls).toEqual(['DeadFeedResource', 'BaseSearchResource']);
  });

  it('a cursor without a bookmark pins the call to the first candidate too, and promotes nothing', async () => {
    const alt: Candidate = { resource: 'AltSearchResource', handler: 'www/search/[scope].js', sourceUrl: '/search/pins/?q={query_uri}', options: { query: '{query}' } };
    const file = learned({ search: [alt] });
    const seeded = fs.readFileSync(file, 'utf8');
    const many = Array.from({ length: 25 }, (_, i) => pin(String(i + 1)));
    const f = fake({
      AltSearchResource: [json(rr(many, 'bm2')), json({ resource_response: { error: { message: 'gone' } } }, 404)],
      BaseSearchResource: [json(rr(many, '-end-'))],
    });
    const src = createPinterestSource({ transport: f.transport, registryFile: file });

    const first = await src.search('cats', { limit: 10 });
    expect(decodeCursor(first.next)).toStrictEqual({ r: 'AltSearchResource', skip: 10 });

    const err = await src.search('cats', { limit: 10, cursor: first.next }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SourceError);
    expect(f.calls).toEqual(['AltSearchResource', 'AltSearchResource']);
    expect(fs.readFileSync(file, 'utf8')).toBe(seeded);
  });

  it('later pages of one call stay on the endpoint that served the first page', async () => {
    const t = withDead({
      DeadFeedResource: [json({ resource_response: { error: { message: 'gone' } } }, 404)],
      BaseSearchResource: [json(rr([pin('1')], 'bm2')), json(rr([pin('2')], '-end-'))],
    });
    const page = await t.src.search('cats', { limit: 5 });
    expect(page.refs.map((r) => r.id)).toEqual(['1', '2']);
    expect(t.calls).toEqual(['DeadFeedResource', 'BaseSearchResource', 'BaseSearchResource']);
  });

  // 3
  it('a page of only promoted pins with a valid bookmark goes on to the next page', async () => {
    const ad = (n: string) => pin(n, `ad${n}`, { is_promoted: true });
    const f = fake({
      BaseSearchResource: [json(rr([ad('1'), ad('2')], 'bm2')), json(rr([pin('3'), pin('4')], '-end-'))],
    });
    const { src } = source(f.transport);
    const page = await src.search('cats', { limit: 5 });
    expect(page.refs.map((r) => r.id)).toEqual(['3', '4']);
    expect(f.calls).toEqual(['BaseSearchResource', 'BaseSearchResource']);
  });

  it('a page that carries nothing at all still ends the loop', async () => {
    const f = fake({ BaseSearchResource: [json(rr([], 'bm2'))] });
    const { src } = source(f.transport);
    const page = await src.search('cats', { limit: 5 });
    expect(page.refs).toEqual([]);
    expect(f.calls).toHaveLength(1);
  });
});

describe('paging', () => {
  it('uses the bookmark as cursor and sends it back as bookmarks', async () => {
    const f = fake({ BaseSearchResource: [json(rr([pin('1'), pin('2')], 'bm2')), json(rr([pin('3')], '-end-'))] });
    const { src } = source(f.transport);

    const first = await src.search('cats', { limit: 2 });
    expect(first.refs.map((r) => r.id)).toEqual(['1', '2']);
    expect(decodeCursor(first.next)).toEqual({ r: 'BaseSearchResource', bm: 'bm2', skip: 0 });
    expect(sentOptions(f.urls[0]!).bookmarks).toBeUndefined();

    const second = await src.search('cats', { limit: 2, cursor: first.next });
    expect(second.refs.map((r) => r.id)).toEqual(['3']);
    expect(second.next).toBeUndefined();
    expect(sentOptions(f.urls[1]!).bookmarks).toEqual(['bm2']);
  });

  it('collects across pages until the limit', async () => {
    const f = fake({ BaseSearchResource: [json(rr([pin('1'), pin('2')], 'b2')), json(rr([pin('3'), pin('4')], 'b3'))] });
    const { src } = source(f.transport);
    const page = await src.search('cats', { limit: 3 });
    expect(page.refs.map((r) => r.id)).toEqual(['1', '2', '3']);
    // the limit landed inside page 2: resume there, after the one ref already returned
    expect(decodeCursor(page.next)).toEqual({ r: 'BaseSearchResource', bm: 'b2', skip: 1 });
  });

  it('resuming mid-page refetches that page and skips what was returned', async () => {
    const f = fake({ BaseSearchResource: [json(rr([pin('1'), pin('2')], 'b2')), json(rr([pin('3'), pin('4')], '-end-'))] });
    const { src } = source(f.transport);
    const first = await src.search('cats', { limit: 3 });
    const second = await src.search('cats', { limit: 3, cursor: first.next });
    expect(second.refs.map((r) => r.id)).toEqual(['4']);
    expect(second.next).toBeUndefined();
    expect(sentOptions(f.urls[2]!).bookmarks).toEqual(['b2']);
  });

  it.each(['not a cursor', '!!!', Buffer.from('{oops').toString('base64url'), Buffer.from('[]').toString('base64url'),
    encodeCursor({ bm: 'x', skip: -1 }), encodeCursor({ bm: 'x', skip: 1.5 }), encodeCursor({ bm: '', skip: 0 }),
    Buffer.from(JSON.stringify({ bm: 5, skip: 0 })).toString('base64url'), Buffer.from(JSON.stringify({ bm: 'x' })).toString('base64url'),
    encodeCursor({ r: '', bm: 'x', skip: 0 }), Buffer.from(JSON.stringify({ r: 5, bm: 'x', skip: 0 })).toString('base64url'),
  ])('a malformed cursor (%s) is refused before any request', async (cursor) => {
    const f = fake({ BaseSearchResource: [json(rr([pin('1')], '-end-'))] });
    const { src } = source(f.transport);
    await expect(src.search('cats', { cursor })).rejects.toBeInstanceOf(RefusedError);
    expect(f.calls).toEqual([]);
  });

  // 230 pins in pages of 100, ids 1..230
  const feed230 = () => {
    const pageOf = (n: number) => Array.from({ length: n === 2 ? 30 : 100 }, (_, i) => pin(String(n * 100 + i + 1)));
    const reply = (url: string) => {
      const bm = sentOptions(url).bookmarks?.[0] as string | undefined;
      const n = bm ? Number(bm.slice(1)) : 0;
      return json(rr(pageOf(n), n === 2 ? '-end-' : `p${n + 1}`));
    };
    return fake({ BaseSearchResource: [reply], BoardResource: [json(rr({ id: '9', name: 'B', pin_count: 230 }))], BoardFeedResource: [reply] });
  };
  const expected = Array.from({ length: 230 }, (_, i) => String(i + 1));

  it.each([25, 7, 100, 230, 1000])('walking the whole feed with limit %i returns every ref once, in order', async (limit) => {
    const { src } = source(feed230().transport);
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 100; guard++) {
      const page = await src.search('cats', { limit, cursor });
      ids.push(...page.refs.map((r) => r.id!));
      cursor = page.next;
      if (!cursor) break;
    }
    expect(cursor).toBeUndefined();
    expect(ids).toEqual(expected);
  });

  it('a limit that lands exactly on a page end resumes at the next bookmark', async () => {
    const { src } = source(feed230().transport);
    const page = await src.search('cats', { limit: 100 });
    expect(page.refs).toHaveLength(100);
    expect(decodeCursor(page.next)).toEqual({ r: 'BaseSearchResource', bm: 'p1', skip: 0 });
  });

  it('a board with 230 pins walked in pieces returns every pin once, without early-end retries', async () => {
    const f = feed230();
    const { src } = source(f.transport);
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 100; guard++) {
      const page = await src.collection!('u/b', { limit: 25, cursor });
      ids.push(...page.refs.map((r) => r.id!));
      cursor = page.next;
      if (!cursor) break;
    }
    expect(ids).toEqual(expected);
    // one BoardFeedResource call per resumed piece (10 pieces), no retries on the short final page
    expect(f.calls.filter((c) => c === 'BoardFeedResource')).toHaveLength(10);
  });

  it('retries a page that replays the previous one, then gives up cleanly', async () => {
    vi.useFakeTimers();
    const f = fake({ BaseSearchResource: [json(rr([pin('1')], 'b2')), json(rr([pin('1')], '-end-'))] });
    const { src } = source(f.transport);
    const p = src.search('cats', { limit: 5 });
    await vi.runAllTimersAsync();
    const page = await p;
    expect(page.refs.map((r) => r.id)).toEqual(['1']);
    expect(page.next).toBeUndefined();
    // first page, then the replay tried again 3 times
    expect(f.calls).toHaveLength(5);
  });

  it('an early "-end-" on a board that has more pins is retried with a fresh session', async () => {
    vi.useFakeTimers();
    const boardData = { id: '555', name: 'B', pin_count: 4 };
    const f = fake({
      BoardResource: [json(rr(boardData))],
      BoardFeedResource: [json(rr([pin('1')], '-end-')), json(rr([pin('1'), pin('2'), pin('3'), pin('4')], '-end-'))],
    });
    const { src } = source(f.transport);
    const p = src.collection!('https://www.pinterest.com/u/b/', { limit: 25 });
    await vi.runAllTimersAsync();
    const page = await p;
    expect(page.refs).toHaveLength(4);
  });

  it('media filters keep only videos or only images', async () => {
    const vid = pin('2', 'v', { videos: { video_list: { V_720P: { url: 'https://v1.pinimg.com/videos/mc/720p/a/b/c/x.mp4' } } } });
    const body = json(rr([pin('1'), vid], '-end-'));
    const a = source(fake({ BaseSearchResource: [body] }).transport).src;
    expect((await a.search('x', { media: 'video' })).refs.map((r) => r.id)).toEqual(['2']);
    const b = source(fake({ BaseSearchResource: [body] }).transport).src;
    expect((await b.search('x', { media: 'image' })).refs.map((r) => r.id)).toEqual(['1']);
  });
});

describe('transport behaviour', () => {
  it('retries a 429 and then succeeds', async () => {
    vi.useFakeTimers();
    const f = fake({ BaseSearchResource: [json({}, 429), json(rr([pin('1')], '-end-'))] });
    const { src } = source(f.transport);
    const p = src.search('cats', { limit: 1 });
    await vi.advanceTimersByTimeAsync(1500);
    expect((await p).refs).toHaveLength(1);
    expect(f.calls).toHaveLength(2);
  });

  it('sends the session cookie and csrf token back after the first response', async () => {
    const seen: Record<string, string>[] = [];
    let n = 0;
    const transport: Transport = async (_url, init) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      const res = json(rr([pin(String(++n))], 'bm'));
      if (n === 1) {
        res.headers.append('set-cookie', 'csrftoken=tok123; Path=/');
        res.headers.append('set-cookie', '_pinterest_sess=abc; Path=/; HttpOnly');
      }
      return res;
    };
    const { src } = source(transport);
    await src.search('cats', { limit: 2 });
    expect(seen[0]!.Cookie).toBeUndefined();
    expect(seen[1]!.Cookie).toBe('csrftoken=tok123; _pinterest_sess=abc');
    expect(seen[1]!['X-CSRFToken']).toBe('tok123');
  });
});

describe('ref input', () => {
  const feed = () => fake({ RelatedPinFeedResource: [relatedFeed()], PinResource: [json(rr(pin(PIN_ID)))] });

  it.each([
    ['numeric id', PIN_ID],
    ['pinterest.com url', `https://www.pinterest.com/pin/${PIN_ID}/`],
    ['regional domain', `https://br.pinterest.com/pin/${PIN_ID}/`],
    ['regional tld', `https://www.pinterest.com.mx/pin/${PIN_ID}`],
    ['slugged url', `https://www.pinterest.com/pin/some-title--${PIN_ID}/`],
    ['without scheme', `pinterest.fr/pin/${PIN_ID}/`],
  ])('related accepts a %s', async (_n, input) => {
    const f = feed();
    const { src } = source(f.transport);
    await src.related!(input, { limit: 1 });
    expect(sentOptions(f.urls[0]!).pin).toBe(PIN_ID);
  });

  const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

  it('follows a pin.it short link through the transport, one manual hop at a time', async () => {
    const f = feed();
    const hops: string[] = [];
    const transport: Transport = async (url, init) => {
      if (new URL(url).host === 'pin.it') {
        hops.push(url);
        expect(init?.redirect).toBe('manual');
        return redirect(`https://www.pinterest.com/pin/${PIN_ID}/?utm=x`);
      }
      return f.transport(url, init);
    };
    const { src } = source(transport);
    const ref = await src.get!('https://pin.it/4abcDEF');
    expect(hops).toEqual(['https://pin.it/4abcDEF']);
    expect(ref.id).toBe(PIN_ID);
    expect(sentOptions(f.urls[0]!).id).toBe(PIN_ID);
  });

  it('follows the real pin.it chain: pin.it -> api.pinterest.com/url_shortener -> /pin/<id>/sent/', async () => {
    const f = feed();
    const hops: string[] = [];
    const transport: Transport = async (url, init) => {
      const u = new URL(url);
      if (u.host === 'pin.it' || u.host === 'api.pinterest.com') {
        hops.push(url);
        expect(init?.redirect).toBe('manual');
        return u.host === 'pin.it'
          ? redirect('https://api.pinterest.com/url_shortener/4kKj2mN/redirect/', 308)
          : redirect(`https://www.pinterest.com/pin/${PIN_ID}/sent/?invite_code=abc&sender=1`);
      }
      return f.transport(url, init);
    };
    const { src } = source(transport);
    expect((await src.get!('https://pin.it/4kKj2mN')).id).toBe(PIN_ID);
    expect(hops).toEqual(['https://pin.it/4kKj2mN', 'https://api.pinterest.com/url_shortener/4kKj2mN/redirect/']);
  });

  it('keeps every hop of a chain through Pinterest hosts on https', async () => {
    const transport: Transport = async () => redirect('http://api.pinterest.com/url_shortener/x/redirect/');
    const { src } = source(transport);
    await expect(src.get!('https://pin.it/x')).rejects.toBeInstanceOf(RefusedError);
  });

  it('only a short link is followed: a pinterest url without a pin id is not fetched', async () => {
    const f = feed();
    const { src } = source(f.transport);
    await expect(src.get!('https://api.pinterest.com/url_shortener/x/redirect/')).rejects.toBeInstanceOf(RefusedError);
    expect(f.calls).toEqual([]);
  });

  it('marks a refusal final for a Pinterest page that is not a pin, not for other hosts', async () => {
    const f = feed();
    const { src } = source(f.transport);
    const reason = async (input: string) => src.get!(input).then(() => undefined, (e: unknown) => e as RefusedError);
    const board = await reason('https://www.pinterest.com/someone/board/');
    expect(board).toBeInstanceOf(RefusedError);
    expect(board?.final).toBe(true);
    const short = await reason('https://pin.it/x'); // the transport answers with no redirect
    expect(short?.final).toBe(true);
    const image = await reason('https://i.pinimg.com/originals/aa/bb/cc.jpg');
    expect(image).toBeInstanceOf(RefusedError);
    expect(image?.final).toBe(false);
  });

  it('refuses a chain of Pinterest hosts that never reaches a pin', async () => {
    let n = 0;
    const transport: Transport = async () => {
      n++;
      return redirect('https://api.pinterest.com/url_shortener/loop/redirect/');
    };
    const { src } = source(transport);
    await expect(src.get!('https://pin.it/x')).rejects.toBeInstanceOf(RefusedError);
    expect(n).toBeLessThanOrEqual(5);
  });

  it('follows a pin.it chain of up to 5 hops, with relative locations', async () => {
    const f = feed();
    let n = 0;
    const transport: Transport = async (url, init) => {
      if (new URL(url).host === 'pin.it') {
        n++;
        return n < 3 ? redirect(`/hop${n}`) : redirect(`https://br.pinterest.com/pin/${PIN_ID}/`);
      }
      return f.transport(url, init);
    };
    const { src } = source(transport);
    expect((await src.get!('https://pin.it/x')).id).toBe(PIN_ID);
    expect(n).toBe(3);
  });

  it('refuses a short link that never leaves pin.it', async () => {
    let n = 0;
    const transport: Transport = async () => {
      n++;
      return redirect('/again');
    };
    const { src } = source(transport);
    await expect(src.get!('https://pin.it/loop')).rejects.toBeInstanceOf(RefusedError);
    expect(n).toBeLessThanOrEqual(5);
  });

  it.each([
    ['a redirect to another host', 'https://evil.example/pin/123/'],
    ['a redirect to a lookalike pinterest host', 'https://pinterest.attacker.test/pin/123/'],
    ['a redirect to http', 'http://www.pinterest.com/pin/123/'],
    ['a redirect to a non-http scheme', 'file:///etc/passwd'],
  ])('refuses %s from pin.it', async (_n, location) => {
    const seen: string[] = [];
    const transport: Transport = async (url) => {
      seen.push(url);
      return redirect(location);
    };
    const { src } = source(transport);
    await expect(src.get!('https://pin.it/x')).rejects.toBeInstanceOf(RefusedError);
    expect(seen).toEqual(['https://pin.it/x']);
  });

  it('refuses a pin.it link over plain http without a request', async () => {
    const f = feed();
    const { src } = source(f.transport);
    await expect(src.get!('http://pin.it/x')).rejects.toBeInstanceOf(RefusedError);
    expect(f.calls).toEqual([]);
  });

  it.each(['https://pinterest.evil.com/pin/123/', 'https://pinterest.attacker.test/pin/123/', 'https://evilpinterest.com/pin/123/', 'https://www.pinterest.com.evil.test/pin/123/'])(
    'refuses a lookalike host: %s',
    async (url) => {
      const { src } = source(feed().transport);
      await expect(src.get!(url)).rejects.toBeInstanceOf(RefusedError);
    }
  );

  it('an anonymous e1_ id is a CapabilityError that explains why', async () => {
    const { src } = source(feed().transport);
    for (const call of [() => src.related!('e1_AfqPShw-JSDYoN'), () => src.get!('e1_AfqPShw-JSDYoN')]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CapabilityError);
      expect((err as CapabilityError).source).toBe('pinterest');
      expect((err as Error).message).toMatch(/anonymous/i);
    }
  });

  it('refuses things that are not pins', async () => {
    const { src } = source(feed().transport);
    await expect(src.related!('https://www.pinterest.com/awsmd_com/app-design/')).rejects.toBeInstanceOf(RefusedError);
    await expect(src.get!('https://evil.example/pin/123/')).rejects.toBeInstanceOf(RefusedError);
    await expect(src.get!('hello world')).rejects.toBeInstanceOf(RefusedError);
  });

  it('get returns the pin with its full description', async () => {
    const long = 'word '.repeat(100);
    const f = fake({ PinResource: [json(rr({ ...pin(PIN_ID), description: long }))] });
    const { src } = source(f.transport);
    const ref = await src.get!(PIN_ID);
    expect(ref.key).toBe(PIN_ID);
    expect(ref.description!.length).toBeGreaterThan(160);
  });
});

describe('collection', () => {
  const boardData = { id: '555', name: 'App design', description: ' UI  ideas ', pin_count: 12, owner: { username: 'awsmd_com' } };
  const make = () =>
    fake({ BoardResource: [json(rr(boardData))], BoardFeedResource: [json(rr([pin('1'), pin('2')], 'b2'))] });

  it.each([['full url', 'https://www.pinterest.com/awsmd_com/app-design/'], ['user/board', 'awsmd_com/app-design'], ['no scheme', 'pinterest.com/awsmd_com/app-design']])(
    'accepts a board as %s',
    async (_n, input) => {
      const f = make();
      const { src } = source(f.transport);
      const page = await src.collection!(input, { limit: 2 });
      expect(page.collection).toEqual({
        name: 'App design',
        url: 'https://www.pinterest.com/awsmd_com/app-design/',
        description: 'UI ideas',
        count: 12,
        owner: 'awsmd_com',
      });
      expect(page.refs.map((r) => r.id)).toEqual(['1', '2']);
      expect(decodeCursor(page.next)).toEqual({ r: 'BoardFeedResource', bm: 'b2', skip: 0 });
      expect(sentOptions(f.urls[0]!)).toMatchObject({ username: 'awsmd_com', slug: 'app-design' });
      expect(sentOptions(f.urls[1]!).board_id).toBe('555');
    }
  );

  it.each([
    ['a regional host', 'https://br.pinterest.com/awsmd_com/app-design/'],
    ['a regional tld', 'https://www.pinterest.com.mx/awsmd_com/app-design'],
    ['extra slashes and a query', 'https://www.pinterest.com/awsmd_com/app-design//?invite_code=x#top'],
  ])('accepts a board link with %s', async (_n, input) => {
    const f = make();
    await source(f.transport).src.collection!(input, { limit: 2 });
    expect(sentOptions(f.urls[0]!)).toMatchObject({ username: 'awsmd_com', slug: 'app-design' });
  });

  it.each(['https://www.pinterest.com/awsmd_com/app-design/dark-mode/', 'br.pinterest.com/awsmd_com/app-design/dark-mode?x=1'])(
    'refuses a board section (%s) before any request and names the board link',
    async (input) => {
      const f = make();
      const err = await source(f.transport).src.collection!(input, { limit: 2 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RefusedError);
      expect((err as Error).message).toBe(
        `"${input}" goes past a board. Board sections are not supported: pass the board link https://www.pinterest.com/awsmd_com/app-design/ for the whole board.`
      );
      expect(f.calls).toEqual([]);
    }
  );

  it.each([
    'https://www.pinterest.com/pin/123456/',
    'https://www.pinterest.com/pin/123456/sent/',
    'https://www.pinterest.com/Pin/123456/',
    'https://www.pinterest.com/%70in/123456/',
    'pin/123456',
    'https://www.pinterest.com/search/pins/?q=cats',
    'https://www.pinterest.com/ideas/art/961238559656/',
    'https://www.pinterest.com/today/article/x/',
    'https://www.pinterest.com/settings/profile/',
    'https://www.pinterest.com/awsmd_com/_saved/',
    'https://www.pinterest.com/awsmd_com/_created/',
    'https://www.pinterest.com/awsmd_com/%5Fsaved/',
  ])('refuses a Pinterest page that is not a board (%s) before any request', async (input) => {
    const f = make();
    const err = await source(f.transport).src.collection!(input, { limit: 2 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as Error).message).toMatch(/is not a board\. Pass https:/);
    expect(f.calls).toEqual([]);
  });

  it('rejects input that is not a board', async () => {
    const { src } = source(make().transport);
    await expect(src.collection!('awsmd_com')).rejects.toBeInstanceOf(RefusedError);
  });
});
