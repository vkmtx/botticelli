import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkError, RefusedError, SourceError } from '../../src/core/errors.js';
import type { Ref } from '../../src/core/types.js';
import { block, channel, fixture, json, many, site, textBlock } from './helpers.js';

const URL_ = 'https://www.are.na/are-na-team/arena-influences';
const keys = (refs: Ref[]) => refs.map((r) => Number(r.key));
const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const failure = (p: Promise<unknown>) => p.then(() => undefined, (e: unknown) => e as Error);

afterEach(() => vi.useRealTimers());

describe('a channel', () => {
  it('gives its details and a Ref for each block with an image, in the order of the site', async () => {
    const { src, seen } = site([], (url) => (url.pathname.endsWith('/contents') ? json(fixture('channel-contents.json')) : undefined));
    const page = await src.collection!(URL_);
    expect(page.collection).toEqual({
      name: 'Arena Influences',
      url: URL_,
      description: 'We are as gods and might as well get good at it. - Stewart Brand',
      count: 126,
      owner: 'are-na-team',
    });
    // the text block (4929062) and the channel inside the channel (9530) have no image of their own
    expect(keys(page.refs)).toEqual([9613792, 1829595, 399146, 12664, 47069, 53134810, 2175982]);
    expect(page.next).toBeUndefined();
    expect(seen.map((s) => s.url.origin)).toEqual(['https://api.are.na', 'https://api.are.na']);
    expect(seen[1]!.url.searchParams.get('sort')).toBe('position_desc');
  });

  it('maps an image block and a link block to Refs', async () => {
    const { src } = site([], (url) => (url.pathname.endsWith('/contents') ? json(fixture('channel-contents.json')) : undefined));
    const { refs } = await src.collection!(URL_);
    expect(refs[0]).toEqual({
      source: 'arena',
      key: '9613792',
      id: '9613792',
      pageUrl: 'https://www.are.na/block/9613792',
      title: 'Sitterwerk, Dynamic Order, 2006',
      description: 'Some words about it.',
      imageUrl: 'https://d2w9rnfcy7mm78.cloudfront.net/9613792/original_08c351c5d78860d9bdb194cd6b4a7dd6.jpg?1606117715',
      width: 2121,
      height: 1268,
      collection: { name: 'Arena Influences', url: URL_ },
      author: 'Ada Example',
      createdAt: '2020-11-23',
    });
    expect(refs[1]).toMatchObject({ sourceLink: 'https://www.example.org/people/portrait.html', sourceDomain: 'example.org' });
    // a video embed is its still, under 500 px wide; the video itself is on another site
    expect(refs[2]).toMatchObject({ lowRes: true, sourceDomain: 'vimeo.com' });
    expect(refs[2]!.video).toBeUndefined();
  });

  it.each([
    ['the page link', URL_],
    ['no scheme, no www', 'are.na/are-na-team/arena-influences'],
    ['a tab of the page', `${URL_}/index?x=1#y`],
    ['the short form of the site', 'https://www.are.na/channel/arena-influences'],
    ['owner/slug', 'are-na-team/arena-influences'],
    ['the slug', ' arena-influences '],
  ])('opens from %s', async (_n, input) => {
    const { src, seen } = site(many(2));
    expect(keys((await src.collection!(input)).refs)).toEqual([1, 2]);
    expect(seen.map((s) => s.url.pathname)).toEqual(['/v3/channels/arena-influences', '/v3/channels/arena-influences/contents']);
  });

  it('a channel called like a profile tab opens from the short form', async () => {
    const { src, seen } = site(many(1));
    expect((await src.collection!('https://www.are.na/channel/index')).refs).toHaveLength(1);
    expect(seen[0]!.url.pathname).toBe('/v3/channels/index');
  });

  it.each([
    ['a block', 'https://www.are.na/block/9613792', /is a block, not a channel/],
    ['a profile', 'https://www.are.na/ada-example', /is not a channel/],
    ['the front page', 'https://www.are.na/', /is not a channel/],
    ['another site', 'https://www.pinterest.com/a/b/', /is not a channel/],
    ['a lookalike host', 'https://www.are.na.evil.test/a/b', /is not a channel/],
    ['an image', 'https://images.are.na/abc/def', /is not a channel/],
    ['dots for a slug', 'a/..', /is not a channel/],
    ['a slug that would change the request', 'https://www.are.na/a/b%2F..%2F..%2Fme', /is not a channel/],
    ['broken escapes', 'https://www.are.na/a/%E0%A4%A', /is not a channel/],
    ['nothing', '  ', /is not a channel/],
    ['a tab of a profile', 'https://www.are.na/ada-example/channels', /is not a channel/],
    ['the index of a profile', 'https://www.are.na/ada-example/index', /is not a channel/],
    ['the blocks of a profile', 'https://www.are.na/ada-example/blocks', /is not a channel/],
    ['a search page', 'https://www.are.na/search/poster', /is not a channel/],
    ['a channel by its number, which Are.na blocks', '275', /by its number/],
    ['a link with only a number', 'https://www.are.na/channel/275', /by its number/],
  ])('refuses %s before any request', async (_n, input, text) => {
    const { src, seen } = site(many(2));
    const err = await failure(src.collection!(input));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toMatch(text);
    expect(seen).toEqual([]);
  });

  it('leaves out blocks that are not ready or whose image is on another host, and repeats', async () => {
    const odd = [
      block(1),
      block(2, { state: 'processing' }),
      block(3, { image: { src: 'https://evil.test/x.jpg', width: 900, height: 900 } }),
      block(4, { image: { src: 'http://images.are.na/x', width: 900, height: 900 } }),
      block(1),
      null,
      { type: 'Image' },
      block(5, { image: { width: 900, height: 900, large: { src: 'https://images.are.na/abc=' } } }),
      block(6, { title: null, user: null, source: { url: 'javascript:alert(1)' } }),
    ];
    const { refs } = await site(odd).src.collection!(URL_);
    expect(keys(refs)).toEqual([1, 5, 6]);
    expect(refs[1]!.imageUrl).toBe('https://images.are.na/abc=');
    expect(refs[2]!.sourceLink).toBeUndefined();
    expect(refs[2]!.sourceDomain).toBeUndefined();
  });
});

describe('paging', () => {
  it('a channel read in pieces of any size loses nothing and repeats nothing', async () => {
    const { src } = site(many(130, (id) => (id % 3 === 0 ? textBlock(id) : block(id))));
    const got: number[] = [];
    let cursor: string | undefined;
    for (const limit of [7, 40, 1, 60, 100]) {
      const page = await src.collection!(URL_, { limit, ...(cursor ? { cursor } : {}) });
      got.push(...keys(page.refs));
      cursor = page.next;
      if (!cursor) break;
    }
    expect(cursor).toBeUndefined();
    expect(got).toEqual(upTo(1, 130).filter((n) => n % 3 !== 0));
  });

  it('no next when the last Ref of the last page was given', async () => {
    const { src } = site(many(50));
    expect((await src.collection!(URL_, { limit: 50 })).next).toBeUndefined();
  });

  it('25 Refs when no limit is given', async () => {
    expect((await site(many(60)).src.collection!(URL_)).refs).toHaveLength(25);
  });

  it('only Refs that pass `accepts` count, and the others come too', async () => {
    const { src } = site(many(60));
    const page = await src.collection!(URL_, { limit: 5, accepts: (r) => Number(r.key) % 2 === 0 });
    expect(keys(page.refs)).toEqual(upTo(1, 10));
    expect(keys((await src.collection!(URL_, { limit: 1, cursor: page.next })).refs)).toEqual([11]);
  });

  it('one call reads three pages at most, and next goes on from there', async () => {
    const { src, pagesRead } = site(many(400, (id) => (id <= 160 ? textBlock(id) : block(id))));
    const first = await src.collection!(URL_, { limit: 5 });
    expect(first.refs).toEqual([]);
    expect(pagesRead()).toEqual([1, 2, 3]);
    expect(keys((await src.collection!(URL_, { limit: 2, cursor: first.next })).refs)).toEqual([161, 162]);
    expect(pagesRead()).toEqual([1, 2, 3, 4]);
  });

  it('a later page that fails leaves what was read, marked partial, and next retries that page', async () => {
    let down = true;
    const { src } = site(many(120), (url) => (down && url.searchParams.get('page') === '2' ? json({}, 404) : undefined));
    const page = await src.collection!(URL_, { limit: 80 });
    expect(keys(page.refs)).toEqual(upTo(1, 50));
    expect(page.partial).toBe(true);
    down = false;
    const rest = await src.collection!(URL_, { limit: 3, cursor: page.next });
    expect(keys(rest.refs)).toEqual([51, 52, 53]);
    expect(rest.partial).toBeUndefined();
  });

  it.each([
    ['garbage', 'zzz'],
    ['a cursor of another Source', Buffer.from(JSON.stringify({ bm: 'x', skip: 3 })).toString('base64url')],
    ['a page out of range', Buffer.from(JSON.stringify({ c: 275, p: 0, s: 0 })).toString('base64url')],
    ['a negative skip', Buffer.from(JSON.stringify({ c: 275, p: 1, s: -1 })).toString('base64url')],
  ])('refuses %s as a cursor before any request', async (_n, cursor) => {
    const { src, seen } = site(many(3));
    const err = await failure(src.collection!(URL_, { cursor }));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toContain('Not a cursor from this source');
    expect(seen).toEqual([]);
  });

  it('refuses the cursor of another channel', async () => {
    const { src } = site(many(90), (url) => (url.pathname === '/v3/channels/other' ? json(channel({ id: 9, slug: 'other' })) : undefined));
    const { next } = await src.collection!(URL_, { limit: 5 });
    const err = await failure(src.collection!('other', { cursor: next }));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toContain('another channel');
  });
});

describe('the read budget', () => {
  it('an answer is used again for five minutes, then asked for again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { src, seen } = site(many(60));
    const { next } = await src.collection!(URL_, { limit: 5 });
    await src.collection!(URL_, { limit: 5, cursor: next });
    expect(seen).toHaveLength(2);
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    await src.collection!(URL_, { limit: 5 });
    expect(seen).toHaveLength(4);
  });

  it('a failed answer is not kept', async () => {
    let down = true;
    const { src } = site(many(3), () => (down ? json({}, 404) : undefined));
    await expect(src.collection!(URL_)).rejects.toBeInstanceOf(SourceError);
    down = false;
    expect((await src.collection!(URL_)).refs).toHaveLength(3);
  });

  it('a 429 that asks for a short wait is sat through once', async () => {
    vi.useFakeTimers();
    const { src, seen } = site(many(3), (_url, n) => (n === 1 ? json({}, 429, { 'retry-after': '4' }) : undefined));
    const page = src.collection!(URL_);
    await vi.advanceTimersByTimeAsync(3900);
    expect(seen).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect((await page).refs).toHaveLength(3);
  });

  it('a 429 that asks for a long wait fails at once and says how long', async () => {
    const { src, seen } = site(many(3), () => json({}, 429, { 'retry-after': '45' }));
    const err = await failure(src.collection!(URL_));
    expect(err).toBeInstanceOf(SourceError);
    expect((err as SourceError).status).toBe(429);
    expect(err!.message).toContain('30 reads a minute');
    expect(err!.message).toContain('Are.na asks to wait 45 s');
    expect(seen).toHaveLength(1);
  });
});

describe('failures', () => {
  it.each([
    [401, 'is not public'],
    [403, 'is not public'],
    [404, 'has no channel "arena-influences"'],
    [408, 'HTTP 408'],
  ])('HTTP %i is a SourceError that says what it means', async (status, text) => {
    const err = await failure(site([], () => json({ error: 'x' }, status)).src.collection!(URL_));
    expect(err).toBeInstanceOf(SourceError);
    expect((err as SourceError).status).toBe(status);
    expect(err!.message).toContain(text);
  });

  it('a 403 that is not from the API names the block, not the channel', async () => {
    const page = () => new Response('<title>Attention Required! | Cloudflare</title>', { status: 403, headers: { 'content-type': 'text/html' } });
    const err = await failure(site([], page).src.collection!(URL_));
    expect((err as SourceError).status).toBe(403);
    expect(err!.message).toContain('blocked this request');
    expect(err!.message).not.toContain('not public');
  });

  it.each([
    ['not JSON', () => new Response('<html>', { status: 200 })],
    ['another shape', () => json({ hello: 1 })],
  ])('an answer that is %s is a SourceError', async (_n, answer) => {
    expect(await failure(site([], answer).src.collection!(URL_))).toBeInstanceOf(SourceError);
    const contents = site([], (url) => (url.pathname.endsWith('/contents') ? answer() : undefined));
    expect(await failure(contents.src.collection!(URL_))).toBeInstanceOf(SourceError);
  });

  it('a host that cannot be reached is a NetworkError', async () => {
    const err = await failure(site([], () => Promise.reject(new TypeError('fetch failed'))).src.collection!(URL_));
    expect(err).toBeInstanceOf(NetworkError);
  });

  it('redirects are not followed', async () => {
    const { src, seen } = site(many(2));
    await src.collection!(URL_);
    expect(seen.map((s) => s.init?.redirect)).toEqual(['error', 'error']);
  });

  it('a cancelled call stops: no further request, and the reason of the caller', async () => {
    const ctl = new AbortController();
    const { src, pagesRead } = site(many(150), (url) => {
      if (url.searchParams.get('page') === '2') ctl.abort(new Error('stop'));
      return undefined;
    });
    expect((await failure(src.collection!(URL_, { limit: 140, signal: ctl.signal })))!.message).toBe('stop');
    expect(pagesRead()).toEqual([1, 2]);
    // even when every answer is at hand
    expect((await failure(src.collection!(URL_, { limit: 5, signal: ctl.signal })))!.message).toBe('stop');
  });
});
