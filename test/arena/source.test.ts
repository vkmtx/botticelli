import { describe, expect, it } from 'vitest';
import { CapabilityError, RefusedError, SourceError } from '../../src/core/errors.js';
import { createArenaSource } from '../../src/sources/arena/index.js';
import { fixture, json, many, site } from './helpers.js';

const failure = (p: Promise<unknown>) => p.then(() => undefined, (e: unknown) => e as Error);
const offline = () => createArenaSource({ transport: async () => Promise.reject(new Error('no request expected')) });

describe('capabilities', () => {
  it('reports what works without a token', () => {
    expect(offline().capabilities()).toEqual({ search: false, related: false, collection: true, get: true, visualSearch: false });
  });

  it('search throws a CapabilityError with the reason whyNot gives', async () => {
    const src = offline();
    const err = await failure(src.search('poster'));
    expect(err).toBeInstanceOf(CapabilityError);
    expect(err!.message).toContain(src.whyNot!('search')!);
    expect(src.whyNot!('search')).toMatch(/Premium/);
  });

  it('whyNot has nothing to say about what is on, and a reason for all that is off', () => {
    const src = offline();
    expect([src.whyNot!('collection'), src.whyNot!('get')]).toEqual([undefined, undefined]);
    expect(src.whyNot!('related')).toBeTruthy();
    expect(src.whyNot!('visualSearch')).toBeTruthy();
  });
});

describe('owns', () => {
  it.each(['https://www.are.na/a/b', 'are.na/block/1', ' https://images.are.na/x= ', 'https://d2w9rnfcy7mm78.cloudfront.net/1/x.jpg', 'https://WWW.ARE.NA/a/b'])('%s', (url) => {
    expect(offline().owns!(url)).toBe(true);
  });
  it.each(['https://www.are.na.evil.test/a', 'https://evilare.na/a', 'https://other.cloudfront.net/1/x.jpg', '9613792', 'a/b', 'https://www.pinterest.com/pin/1/'])('not %s', (url) => {
    expect(offline().owns!(url)).toBe(false);
  });
});

describe('get', () => {
  const blocks = (name = 'block-image.json') => site([], (url) => (url.pathname.startsWith('/v3/blocks/') ? json(fixture(name)) : undefined));

  it.each(['9613792', 'https://www.are.na/block/9613792', 'are.na/block/9613792?x=1'])('a block from %s', async (input) => {
    const { src, seen } = blocks();
    const ref = await src.get!(input);
    expect(ref).toMatchObject({ source: 'arena', key: '9613792', id: '9613792', altText: 'Library shelves', width: 2121 });
    expect(ref.collection).toBeUndefined();
    expect(seen.map((s) => s.url.href)).toEqual(['https://api.are.na/v3/blocks/9613792']);
  });

  it('a block with no image is refused for good, with its kind', async () => {
    const err = await failure(blocks('block-text.json').src.get!('4929062'));
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as RefusedError).final).toBe(true);
    expect(err!.message).toContain('has no image to show: it is of type "text"');
  });

  it.each(['https://www.are.na/are-na-team/arena-influences', 'https://www.are.na/ada-example', 'https://www.are.na/block/', 'https://www.are.na/block/12x'])('another page of the site, %s, is refused for good', async (input) => {
    const { src, seen } = blocks();
    const err = await failure(src.get!(input));
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as RefusedError).final).toBe(true);
    expect(seen).toEqual([]);
  });

  it.each(['https://images.are.na/abc=', 'https://d2w9rnfcy7mm78.cloudfront.net/1/x.jpg', 'https://example.com/a', 'hello', ''])('%j is not a block, and may still be an image', async (input) => {
    const { src, seen } = blocks();
    const err = await failure(src.get!(input));
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as RefusedError).final).toBe(false);
    expect(seen).toEqual([]);
  });

  it.each([
    [404, 'has no block 5'],
    [401, 'is not public'],
  ])('HTTP %i', async (status, text) => {
    const err = await failure(site([], () => json({}, status)).src.get!('5'));
    expect(err).toBeInstanceOf(SourceError);
    expect(err!.message).toContain(text);
  });
});

describe('health', () => {
  it('checks a channel and a block, and says why search is skipped', async () => {
    const { src, seen } = site(many(9), (url) => (url.pathname.startsWith('/v3/blocks/') ? json(fixture('block-image.json')) : undefined));
    const { source, checks } = await src.health!();
    expect(source).toBe('arena');
    expect(checks.map((c) => [c.capability, c.ok])).toEqual([['collection', true], ['get', true], ['search', false]]);
    expect(checks[2]!.skipped).toMatch(/Premium/);
    expect(seen).toHaveLength(3);
  });

  it('asks the site each time, even when an answer is at hand', async () => {
    const { src, seen } = site(many(9), (url) => (url.pathname.startsWith('/v3/blocks/') ? json(fixture('block-image.json')) : undefined));
    await src.health!();
    await src.health!();
    expect(seen).toHaveLength(6);
  });

  it('a failure is named, and the other check still runs', async () => {
    const { src } = site([], (url) => (url.pathname.startsWith('/v3/blocks/') ? json(fixture('block-image.json')) : json({}, 404)));
    const { checks } = await src.health!();
    expect(checks[0]).toMatchObject({ ok: false, error: expect.stringContaining('has no channel') });
    expect(checks[1]!.ok).toBe(true);
  });

  it('a channel that comes back with no Refs is a failure', async () => {
    const { src } = site([], (url) => (url.pathname.startsWith('/v3/blocks/') ? json(fixture('block-image.json')) : undefined));
    expect((await src.health!()).checks[0]).toMatchObject({ ok: false, error: expect.stringContaining('answered with no refs') });
  });

  it('a cancel stops it', async () => {
    const ctl = new AbortController();
    ctl.abort(new Error('stop'));
    const { src, seen } = site(many(9));
    expect((await failure(src.health!({ signal: ctl.signal })))!.message).toBe('stop');
    expect(seen).toEqual([]);
  });
});
