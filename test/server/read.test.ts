import { afterEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CapabilityError } from '../../src/core/errors.js';
import type { Ref } from '../../src/core/types.js';
import { dhash, hamming } from '../../src/pipeline/dedupe.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { img, json as jsonAnswer, rr, sentOptions, tmpFile } from '../pinterest/helpers.js';
import { BLACK, pngBytes, WHITE, wordmark } from '../pipeline/helpers.js';
import { cleanup, connect, fakeSource, makeCtx, makeRef, seededImage } from './helpers.js';

afterEach(cleanup);

type Result = Awaited<ReturnType<Client['callTool']>>;
type Content = Array<{ type: string; text?: string; mimeType?: string; data?: string }>;

const content = (r: Result) => r.content as Content;
const text = (r: Result) => content(r)[0]!.text!;
// biome-ignore lint/suspicious/noExplicitAny: each tool returns its own shape; typing all of them would bloat every test
const json = (r: Result) => JSON.parse(text(r)) as Record<string, any>;
const call = (client: Client, name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });

/** Six Refs: a shop-domain one, a low-res one, two near-identical images, two distinct. */
function fixture() {
  const same = seededImage('same');
  const refs: Ref[] = [
    makeRef('shop', { sourceDomain: 'etsy.com' }),
    makeRef('small', { lowRes: true, width: 300, height: 400 }),
    makeRef('orig'),
    makeRef('copy'),
    makeRef('other1'),
    makeRef('other2'),
  ];
  const images = {
    'https://i.example/orig.jpg': same,
    'https://i.example/copy.jpg': same,
  };
  return { refs, images };
}

describe('risk: capability and third-party input', () => {
  it('related on a Source with related: false is an error naming source and capability', async () => {
    const source = fakeSource([makeRef('a')], { capabilities: { related: false } });
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    for (const ref of ['#1', 'https://www.pinterest.com/pin/a/']) {
      const res = await call(client, 'related', { ref });
      expect(res.isError).toBe(true);
      expect(text(res)).toContain('pinterest');
      expect(text(res)).toContain('related');
    }
    expect(source.calls.related).toEqual([]);
  });

  it('look with an off-CDN URL is an error and the Source never fetches it', async () => {
    const source = fakeSource([makeRef('a')]);
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'look', { refs: ['https://evil.example/a.jpg'] });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('evil.example');
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('an unknown Handle is an error, not a crash', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')])] }));
    const res = await call(client, 'get', { ref: '#9' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('#9');
  });

  it('rejects out-of-range input at the schema', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')])] }));
    expect((await call(client, 'search', { query: 'x', limit: 101 })).isError).toBe(true);
    expect((await call(client, 'look', { refs: [] })).isError).toBe(true);
  });
});

describe('search → look → get → palette', () => {
  it('returns different logos on a plain background instead of calling them reposts', async () => {
    const a = wordmark(236, 236, '1101011', BLACK, WHITE);
    const b = wordmark(236, 236, '1011101', BLACK, WHITE);
    expect(hamming(dhash(a), dhash(b))).toBeLessThanOrEqual(6);
    const refs = [makeRef('a'), makeRef('b')];
    const source = fakeSource(refs, { images: { [refs[0]!.imageUrl]: a, [refs[1]!.imageUrl]: b } });
    const client = await connect(await makeCtx({ sources: [source] }));

    const body = json(await call(client, 'search', { query: 'logo' }));
    expect(body.refs.map((r: { title: string }) => r.title)).toEqual(['a', 'b']);
    expect(body.dropped).toEqual([]);
  });

  it('filters, drops reposts, numbers, renders a Sheet and caches the search', async () => {
    const { refs, images } = fixture();
    const source = fakeSource(refs, { images });
    const client = await connect(await makeCtx({ sources: [source] }));

    const res = await call(client, 'search', { query: 'x', sheet: true });
    expect(res.isError).toBeFalsy();
    const body = json(res);
    const reasons = (body.dropped as { reason: string; count: number }[]).map((d) => d.reason);
    expect(reasons).toContain('blocked domain: etsy.com');
    expect(reasons).toContain('low-res');
    expect(reasons.some((r) => r.startsWith('repost of '))).toBe(true);
    const found = body.refs as { handle: string; stable: string; title: string }[];
    expect(found.map((r) => r.handle)).toEqual(['#1', '#2', '#3']);
    expect(found.every((r) => /^p:[0-9a-f]{4,}$/.test(r.stable))).toBe(true);
    expect(content(res)[1]!.type).toBe('image');
    expect(content(res)[1]!.mimeType).toBe('image/jpeg');

    await call(client, 'search', { query: 'x', sheet: true });
    expect(source.calls.search).toHaveLength(1);

    const look = await call(client, 'look', { refs: ['#1', '#2'] });
    expect(look.isError).toBeFalsy();
    expect(content(look).filter((c) => c.type === 'image')).toHaveLength(1);

    const stable = found[0]!.stable;
    const got = await call(client, 'get', { ref: '#1' });
    expect(got.isError).toBeFalsy();
    expect(json(got)).toMatchObject({ stable, key: found[0]!.title });
    expect((await call(client, 'get', { ref: stable })).isError).toBeFalsy();

    const pal = await call(client, 'palette', { refs: ['#1', '#2'] });
    expect(pal.isError).toBeFalsy();
    const p = json(pal);
    expect(p.refs).toHaveLength(2);
    expect(p.refs[0].input).toBe('#1');
    expect(p.set.length).toBeGreaterThan(0);
    expect(p.set.length).toBeLessThanOrEqual(5);
    expect(p.set.every((h: string) => /^#[0-9a-f]{6}$/.test(h))).toBe(true);
  });

  it('look does not renumber, and accepts stable Handles', async () => {
    const { refs, images } = fixture();
    const client = await connect(await makeCtx({ sources: [fakeSource(refs, { images })] }));
    const first = json(await call(client, 'search', { query: 'x' }));
    expect(content(await call(client, 'search', { query: 'x' }))).toHaveLength(1);
    await call(client, 'look', { refs: [first.refs[2].stable, '#1'], size: 'large' });
    const again = json(await call(client, 'get', { ref: '#3' }));
    expect(again.key).toBe(first.refs[2].title);
  });

  it('search limit, cursor and next with one Source', async () => {
    const refs = ['a', 'b', 'c', 'd'].map((k) => makeRef(k));
    const source = fakeSource(refs);
    const client = await connect(await makeCtx({ sources: [source] }));
    const one = json(await call(client, 'search', { query: 'x', limit: 2 }));
    expect(one.refs).toHaveLength(2);
    expect(one.next).toBe('2');
    const two = json(await call(client, 'search', { query: 'x', limit: 2, cursor: one.next }));
    expect(two.refs.map((r: { title: string }) => r.title)).toEqual(['c', 'd']);
    expect(two.next).toBeUndefined();
  });

  it.each([
    ['related', { ref: 'a' }],
    ['collection', { url: 'https://www.pinterest.com/x/y/' }],
  ] as const)('%s takes the cursor its next hands out', async (tool, args) => {
    const refs = ['a', 'b', 'c', 'd'].map((k) => makeRef(k));
    const client = await connect(await makeCtx({ sources: [fakeSource(refs)] }));
    const one = json(await call(client, tool, { ...args, limit: 2 }));
    expect(one.next).toBe('2');
    const two = json(await call(client, tool, { ...args, limit: 2, cursor: one.next }));
    expect(two.refs.map((r: { title: string }) => r.title)).toEqual(['c', 'd']);
    expect(two.next).toBeUndefined();
  });

  it('search takes several queries and numbers their refs together, interleaved', async () => {
    const source = fakeSource([], {
      byQuery: {
        'tipografia cinética': [makeRef('pt1'), makeRef('pt2')],
        'kinetic typography': [makeRef('en1'), makeRef('en2')],
      },
    });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = json(await call(client, 'search', { query: ['tipografia cinética', 'kinetic typography'] }));
    expect(res.refs.map((r: { handle: string; title: string }) => `${r.handle} ${r.title}`)).toEqual([
      '#1 pt1',
      '#2 en1',
      '#3 pt2',
      '#4 en2',
    ]);
    // The queries run in parallel, so the order of the calls is not fixed.
    expect(source.calls.search.map((c) => c.query).sort()).toEqual(['kinetic typography', 'tipografia cinética']);
    expect(res.next).toBeUndefined();
  });

  it('a ref two queries both find comes back once', async () => {
    const shared = makeRef('both');
    const source = fakeSource([], { byQuery: { a: [shared, makeRef('a2')], b: [makeRef('b1'), shared] } });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = json(await call(client, 'search', { query: ['a', 'b'] }));
    expect(res.refs.map((r: { title: string }) => r.title)).toEqual(['both', 'b1', 'a2']);
    expect(res.dropped).toEqual([]);
  });

  it('several queries keep their turns even when one ranks higher', async () => {
    const source = fakeSource([], {
      byQuery: {
        pt: [makeRef('pt1'), makeRef('pt2')],
        en: [makeRef('en1', { saves: 50 }), makeRef('en2', { saves: 40 })],
      },
    });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = json(await call(client, 'search', { query: ['pt', 'en'], limit: 2 }));
    expect(res.refs.map((r: { title: string }) => r.title)).toEqual(['pt1', 'en1']);
  });

  it('search refuses a cursor with several queries', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')])] }));
    const res = await call(client, 'search', { query: ['a', 'b'], cursor: '2' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('one query');
  });

  it('search refuses more than three queries', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')])] }));
    expect((await call(client, 'search', { query: ['a', 'b', 'c', 'd'] })).isError).toBe(true);
    expect((await call(client, 'search', { query: [] })).isError).toBe(true);
  });

  it('config filters apply and input filters override them', async () => {
    const refs = [makeRef('wide', { width: 900, height: 600 }), makeRef('tall')];
    const ctx = await makeCtx({ sources: [fakeSource(refs)] });
    ctx.config = { ...ctx.config, filters: { orientation: 'portrait' } };
    const client = await connect(ctx);
    const a = json(await call(client, 'search', { query: 'x' }));
    expect(a.refs.map((r: { title: string }) => r.title)).toEqual(['tall']);
    const b = json(await call(client, 'search', { query: 'x', filters: { orientation: 'any' } }));
    expect(b.refs).toHaveLength(2);
  });
});

describe('lean list results', () => {
  it('a listed ref carries what the agent chooses by, and get gives the rest', async () => {
    const full = makeRef('a', {
      description: 'long text',
      altText: 'a poster',
      sourceLink: 'https://site.example/a',
      sourceDomain: 'site.example',
      author: 'ana',
      saves: 12,
      createdAt: '2026-01-02',
      dominantColor: '#112233',
      collection: { name: 'Inspo', url: 'https://www.pinterest.com/ana/inspo/' },
    });
    const client = await connect(await makeCtx({ sources: [fakeSource([full])] }));
    const res = await call(client, 'search', { query: 'x' });
    const [ref] = json(res).refs;
    expect(Object.keys(ref).sort()).toEqual(
      ['author', 'handle', 'height', 'pageUrl', 'palette', 'saves', 'source', 'sourceDomain', 'stable', 'title', 'width'].sort()
    );
    expect(text(res)).not.toContain('\n');
    expect(json(await call(client, 'get', { ref: '#1' }))).toMatchObject({ description: 'long text', imageUrl: full.imageUrl });
  });

  it('names an untitled ref by its alt text, cut short, and marks videos', async () => {
    const refs = [
      makeRef('a', { title: undefined, altText: 'x'.repeat(300) }),
      makeRef('v', { video: { url: 'https://i.example/v.mp4', seconds: 8 } }),
    ];
    const client = await connect(await makeCtx({ sources: [fakeSource(refs)] }));
    const out = json(await call(client, 'search', { query: 'x' })).refs;
    expect(out[0].title.length).toBeLessThanOrEqual(120);
    expect(out[0].title).toMatch(/^x+…$/);
    expect(out[1].video).toEqual({ seconds: 8 });
  });

  it('dropped counts each reason, and names the kept ref of a repost by its handle', async () => {
    const same = seededImage('same');
    const refs = [makeRef('s1', { sourceDomain: 'etsy.com' }), makeRef('s2', { sourceDomain: 'etsy.com' }), makeRef('orig'), makeRef('copy')];
    const images = { [refs[2]!.imageUrl]: same, [refs[3]!.imageUrl]: same };
    const client = await connect(await makeCtx({ sources: [fakeSource(refs, { images })] }));
    expect(json(await call(client, 'search', { query: 'x' })).dropped).toEqual([
      { reason: 'blocked domain: etsy.com', count: 2 },
      { reason: 'repost of #1', count: 1 },
    ]);
  });

  it('counts every width under the minimum as one reason', async () => {
    const refs = [makeRef('a', { width: 810 }), makeRef('b', { width: 612 }), makeRef('c', { width: 1200 })];
    const client = await connect(await makeCtx({ sources: [fakeSource(refs)] }));
    const body = json(await call(client, 'search', { query: 'x', filters: { minWidth: 1000 } }));
    expect(body.dropped).toEqual([{ reason: 'min-width: under 1000', count: 2 }]);
  });

  it('counts failed thumbnails with one cause as one reason, without their URLs', async () => {
    const source = fakeSource([makeRef('a'), makeRef('b')]);
    source.fetchImage = async (url) => {
      throw new Error(`${url} answered HTTP 403`);
    };
    const client = await connect(await makeCtx({ sources: [source] }));
    expect(json(await call(client, 'search', { query: 'x' })).dropped).toEqual([{ reason: 'thumbnail: the image answered HTTP 403', count: 2 }]);
  });

  it('never cuts a title inside an emoji', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a', { title: `${'x'.repeat(118)}🎨 poster` })])] }));
    expect(json(await call(client, 'search', { query: 'x' })).refs[0].title).toBe(`${'x'.repeat(118)}🎨…`);
  });

  it('get answers from the session for a Handle the Source cannot look up again', async () => {
    const anonymous = makeRef('e1', { id: undefined, pageUrl: undefined, description: 'only here' });
    const source = fakeSource([anonymous]);
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    const got = await call(client, 'get', { ref: '#1' });
    expect(got.isError).toBeFalsy();
    expect(json(got)).toMatchObject({ key: 'e1', description: 'only here', imageUrl: anonymous.imageUrl });
    expect(json(got).dhash).toMatch(/^[0-9a-f]{16}$/);
    expect(source.calls.get).toEqual([]);
  });
});

describe('third-party text', () => {
  const long = 'z'.repeat(5000);
  const noisy = makeRef('a', {
    title: `One\u0000two\u001b[31m\r\nthree ${long}`,
    description: `first line\nsecond\u0007 ${long}`,
    altText: long,
    author: `ana\u009b ${long}`,
    sourceDomain: `site\u0000.example${long}`,
    sourceLink: `https://site.example/${long}`,
    collection: { name: `Inspo\n${long}`, url: 'https://www.pinterest.com/ana/inspo/' },
  });
  const CONTROL = /\p{Cc}/u;
  const size = (s: string) => [...s].length;

  it('a list result carries it without control characters and cut with an ellipsis', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([noisy])] }));
    const [ref] = json(await call(client, 'search', { query: 'x' })).refs;
    for (const field of ['title', 'author', 'sourceDomain']) {
      expect(ref[field], field).not.toMatch(CONTROL);
      expect(ref[field], field).toMatch(/…$/);
    }
    expect(ref.title.startsWith('One two [31m three ')).toBe(true);
    expect(size(ref.title)).toBeLessThanOrEqual(200);
    expect(size(ref.author)).toBe(200);
    expect(size(ref.sourceDomain)).toBeLessThanOrEqual(200);
  });

  it('get cuts title and author at 200 characters, description and altText at 1,000', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([noisy])] }));
    await call(client, 'search', { query: 'x' });
    for (const input of ['#1', 'a']) {
      const got = json(await call(client, 'get', { ref: input }));
      expect(size(got.title)).toBe(200);
      expect(size(got.author)).toBe(200);
      expect(size(got.description)).toBe(1000);
      expect(size(got.altText)).toBe(1000);
      expect(size(got.collection.name)).toBe(200);
      expect(got.description.startsWith('first line second ')).toBe(true);
      for (const value of [got.title, got.author, got.description, got.sourceDomain, got.collection.name]) {
        expect(value).not.toMatch(CONTROL);
        expect(value).toMatch(/…$/);
      }
      // A cut URL would point somewhere else, so an absurdly long one is left out.
      expect(got.sourceLink).toBeUndefined();
      expect(got.imageUrl).toBe(noisy.imageUrl);
      expect(got.collection.url).toBe('https://www.pinterest.com/ana/inspo/');
    }
  });

  it('get of a ref that cannot be looked up again is cut the same way', async () => {
    const anonymous = { ...noisy, id: undefined, pageUrl: undefined };
    const client = await connect(await makeCtx({ sources: [fakeSource([anonymous])] }));
    await call(client, 'search', { query: 'x' });
    const got = json(await call(client, 'get', { ref: '#1' }));
    expect(size(got.description)).toBe(1000);
    expect(size(got.author)).toBe(200);
  });

  it('collection info is cut too', async () => {
    const info = { url: 'https://www.pinterest.com/x/y/', name: long, owner: `o\u0000${long}`, description: long, count: 3 };
    const client = await connect(await makeCtx({ sources: [fakeSource([makeRef('a')], { collection: info })] }));
    const { collection } = json(await call(client, 'collection', { url: info.url }));
    expect([size(collection.name), size(collection.owner), size(collection.description)]).toEqual([200, 200, 1000]);
    expect(collection.owner).not.toMatch(CONTROL);
    expect(collection).toMatchObject({ url: info.url, count: 3 });
  });
});

describe('filling the limit', () => {
  const shop = (key: string) => makeRef(key, { sourceDomain: 'etsy.com' });
  const titles = (body: ReturnType<typeof json>) => body.refs.map((r: { title: string }) => r.title);
  const PIN_PAGE = 25;

  /** The real Pinterest adapter over an endless fake feed of 25-pin pages; `hits` lists the pages read. */
  function endlessPinterest(pinAt: (i: number) => object) {
    const hits: number[] = [];
    const source = createPinterestSource({
      registryFile: tmpFile(),
      defaultCookieFile: tmpFile('none.cookie'),
      transport: async (url) => {
        if (new URL(url).host === 'i.pinimg.com') {
          return new Response(new Uint8Array(pngBytes(seededImage(url.split('/').pop()!))), { headers: { 'content-type': 'image/png' } });
        }
        if (!url.includes('/resource/')) return new Response('');
        const page = Number((sentOptions(url).bookmarks?.[0] ?? 'p0').slice(1));
        hits.push(page);
        const results = Array.from({ length: PIN_PAGE }, (_, k) => {
          const n = page * PIN_PAGE + k;
          return { id: String(1000 + n), type: 'pin', title: `t${n}`, images: { orig: img(String(n + 1).padStart(32, '0')) }, ...pinAt(n) };
        });
        return jsonAnswer(rr({ results }, `p${page + 1}`));
      },
    });
    return { source, hits };
  }

  it('Pinterest reads on past filtered pins, each page once, and next skips none', async () => {
    const { source, hits } = endlessPinterest((n) => ({ domain: n % 6 ? 'etsy.com' : 'ok.com' }));
    const client = await connect(await makeCtx({ sources: [source] }));
    const one = json(await call(client, 'search', { query: 'x', limit: 6 }));
    expect(titles(one).sort()).toEqual(['t0', 't12', 't18', 't24', 't30', 't6']);
    expect(hits).toEqual([0, 1]);
    expect(one.dropped).toEqual([{ reason: 'blocked domain: etsy.com', count: 25 }]);
    const two = json(await call(client, 'search', { query: 'x', limit: 6, cursor: one.next }));
    expect(titles(two).sort()).toEqual(['t36', 't42', 't48', 't54', 't60', 't66']);
  });

  it.each([
    ['no pin passes the filters', {}, { domain: 'etsy.com' }],
    ['the media filter finds nothing', { filters: { media: 'video' } }, {}],
  ])('reads at most the 12 pages of one request when %s', async (_why, args, pin) => {
    const { source, hits } = endlessPinterest(() => pin);
    const client = await connect(await makeCtx({ sources: [source] }));
    const body = json(await call(client, 'search', { query: 'x', limit: 6, ...args }));
    expect(body.refs).toEqual([]);
    expect(hits).toHaveLength(12);
    expect(body.next).toBeDefined();
  });

  it.each([
    ['related', { ref: 'a' }],
    ['collection', { url: 'https://www.pinterest.com/x/y/' }],
    ['visual_search', { ref: '777' }],
  ] as const)('%s fills its limit too', async (tool, args) => {
    const source = fakeSource([shop('s1'), makeRef('a'), makeRef('b'), makeRef('c')], { capabilities: { visualSearch: true } });
    const client = await connect(await makeCtx({ sources: [source] }));
    const body = json(await call(client, tool, { ...args, limit: 2 }));
    expect(titles(body)).toEqual(['a', 'b']);
    expect(body.next).toBe('3');
  });

  it('the cache keeps a search apart per filter, and answers dropped the same', async () => {
    const source = fakeSource([shop('s1'), makeRef('a'), makeRef('b')]);
    const client = await connect(await makeCtx({ sources: [source] }));
    const args = { query: 'x', limit: 1 };
    const first = json(await call(client, 'search', args));
    expect(first.dropped).toEqual([{ reason: 'blocked domain: etsy.com', count: 1 }]);
    expect(json(await call(client, 'search', args))).toEqual(first);
    expect(source.calls.search).toHaveLength(1);
    expect(titles(json(await call(client, 'search', { ...args, filters: { blockDomains: [] } })))).toEqual(['s1']);
    // The answer above could also come from the first page: the Source must have been asked again.
    expect(source.calls.search).toHaveLength(2);
  });

  /** a, copy, copy, … : every ref after the first is a Repost of it. */
  const copies = (n: number) => {
    const refs = Array.from({ length: n }, (_, i) => makeRef(`c${i}`));
    return { refs, images: Object.fromEntries(refs.map((r) => [r.imageUrl, seededImage('same')])) };
  };

  it('replaces Reposts, asking only for what is missing, twice at most', async () => {
    const { refs, images } = copies(20);
    const source = fakeSource(refs, { images });
    const client = await connect(await makeCtx({ sources: [source] }));
    const body = json(await call(client, 'search', { query: 'x', limit: 3 }));
    expect(titles(body)).toEqual(['c0']);
    expect(source.calls.search.map((c) => c.opts)).toEqual([{ limit: 3 }, { limit: 2, cursor: '3' }, { limit: 2, cursor: '5' }]);
    expect(body.next).toBe('7');
  });

  it('keeps what it has when a refill fails, and next points at the page that failed', async () => {
    const { refs, images } = copies(4);
    const source = fakeSource(refs, { images });
    const search = source.search.bind(source);
    source.search = async (q, o) => {
      if (o?.cursor) throw new Error('page 2 is down');
      return search(q, o);
    };
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'search', { query: 'x', limit: 2 });
    expect(res.isError).toBeFalsy();
    expect(titles(json(res))).toEqual(['c0']);
    expect(json(res).next).toBe('2');
  });

  it('several queries fill the limit together', async () => {
    const source = fakeSource([], {
      byQuery: { pt: [shop('s1'), makeRef('pt1'), makeRef('pt2')], en: [shop('s2'), makeRef('en1'), makeRef('en2')] },
    });
    const client = await connect(await makeCtx({ sources: [source] }));
    expect(titles(json(await call(client, 'search', { query: ['pt', 'en'], limit: 2 })))).toEqual(['pt1', 'en1']);
    expect(titles(json(await call(client, 'search', { query: ['pt', 'en'], limit: 4 })))).toEqual(['pt1', 'en1', 'pt2', 'en2']);
  });
});

describe('the order of a search', () => {
  const titles = (body: ReturnType<typeof json>) => body.refs.map((r: { title: string }) => r.title);
  /** The first is the best match and the least impressive: narrow and with no origin. */
  const feed = (q: string) => [
    makeRef(`${q}1`, { width: 600 }),
    makeRef(`${q}2`, { width: 700 }),
    makeRef(`${q}3`, { width: 3000, sourceDomain: 'behance.net' }),
  ];

  it('one query keeps the Source order, with nothing cut and nothing reported', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource(feed('a'))] }));
    const body = json(await call(client, 'search', { query: 'x' }));
    expect(titles(body)).toEqual(['a1', 'a2', 'a3']);
    expect(body.dropped).toEqual([]);
  });

  it("several queries cut by the Source's order and say how many refs the limit left out", async () => {
    const source = fakeSource([], { byQuery: { a: feed('a'), b: feed('b') } });
    const client = await connect(await makeCtx({ sources: [source] }));
    const body = json(await call(client, 'search', { query: ['a', 'b'], limit: 3 }));
    expect(titles(body)).toEqual(['a1', 'b1', 'a2']);
    expect(body.dropped).toEqual([{ reason: 'over the limit', count: 3 }]);
    expect(body.next).toBeUndefined();
  });

  it('a low-res ref the call lets in goes after the others', async () => {
    const source = fakeSource([makeRef('small', { lowRes: true, width: 300 }), makeRef('a'), makeRef('b')]);
    const client = await connect(await makeCtx({ sources: [source] }));
    const body = json(await call(client, 'search', { query: 'x', filters: { excludeLowRes: false } }));
    expect(titles(body)).toEqual(['a', 'b', 'small']);
  });
});

describe('filters on the other list tools', () => {
  const refs = [
    makeRef('shop', { sourceDomain: 'etsy.com' }),
    makeRef('small', { lowRes: true, width: 300, height: 400 }),
    makeRef('wide', { width: 1200, height: 800 }),
  ];
  const titles = (body: ReturnType<typeof json>) => body.refs.map((r: { title: string }) => r.title);

  it.each([
    ['related', { ref: 'a' }],
    ['collection', { url: 'https://www.pinterest.com/x/y/' }],
    ['visual_search', { ref: '777' }],
  ] as const)('%s keeps the default drops, and filters override them and the config for that call', async (tool, args) => {
    const ctx = await makeCtx({ sources: [fakeSource(refs, { capabilities: { visualSearch: true } })] });
    ctx.config = { ...ctx.config, filters: { orientation: 'landscape' } };
    const client = await connect(ctx);
    expect(titles(json(await call(client, tool, args)))).toEqual(['wide']);
    const open = { orientation: 'any', excludeLowRes: false, blockDomains: [] };
    const res = await call(client, tool, { ...args, filters: open });
    expect(res.isError, text(res)).toBeFalsy();
    const all = json(res);
    expect(titles(all)).toEqual(['shop', 'small', 'wide']);
    expect(all.dropped).toEqual([]);
    // Per call: the next one is back to the config.
    expect(titles(json(await call(client, tool, args)))).toEqual(['wide']);
    expect((await call(client, tool, { ...args, filters: { nope: 1 } })).isError).toBe(true);
  });
});

describe('related and collection', () => {
  it('related passes the Ref pageUrl to the Source and keeps its order', async () => {
    const refs = ['a', 'b', 'c'].map((k) => makeRef(k));
    const source = fakeSource(refs);
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'related', { ref: '#2', sheet: true });
    expect(res.isError).toBeFalsy();
    expect(source.calls.related).toEqual(['https://www.pinterest.com/pin/b/']);
    expect(json(res).refs.map((r: { title: string }) => r.title)).toEqual(['a', 'b', 'c']);
    expect(content(res)[1]!.mimeType).toBe('image/jpeg');
  });

  it('collection returns collection info', async () => {
    const source = fakeSource([makeRef('a'), makeRef('b')], { collection: { name: 'Warm light', url: 'u' } });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'collection', { url: ' https://www.pinterest.com/x/y/ ' });
    expect(res.isError).toBeFalsy();
    expect(json(res).collection.name).toBe('Warm light');
    expect(json(res).refs).toHaveLength(2);
    expect(source.calls.collection).toEqual(['https://www.pinterest.com/x/y/']);
  });

  it('collection on a Source without the Capability is an error', async () => {
    const source = fakeSource([], { capabilities: { collection: false }, omit: ['collection'] });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'collection', { url: 'https://www.pinterest.com/x/y/' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('collection');
  });
});

describe('a Handle whose ref has no page of its own', () => {
  const board = 'https://www.pinterest.com/ana/inspo/';
  const pageless = (over: Partial<Ref> = {}) => makeRef('c8864fd72613f8d4', { id: undefined, pageUrl: undefined, title: 'anon', ...over });

  it.each(['related', 'visual_search'])('%s refuses it before any request, naming the handle that was sent', async (tool) => {
    for (const capabilities of [{ visualSearch: true }, { visualSearch: false }]) {
      const source = fakeSource([pageless({ collection: { url: board } })], { capabilities, login: async () => 'ok' });
      const client = await connect(await makeCtx({ sources: [source] }));
      const found = json(await call(client, 'search', { query: 'x' })).refs[0];
      const before = source.calls.fetchImage.length;
      for (const handle of ['#1', found.stable]) {
        const res = await call(client, tool, { ref: handle });
        expect(res.isError).toBe(true);
        expect(text(res)).toContain(`${handle} has no page of its own`);
        expect(text(res)).toContain('login tool');
        expect(text(res)).toContain('search again');
        expect(text(res)).toContain(`collection tool: ${board}`);
        expect(text(res)).not.toContain('c8864fd72613f8d4');
      }
      expect([source.calls.related, source.calls.visualSearch, source.calls.get]).toEqual([[], [], []]);
      expect(source.calls.fetchImage).toHaveLength(before);
    }
  });

  it.each([
    ['related', 'related'],
    ['visual_search', 'visualSearch'],
  ] as const)('%s offers no login to who is logged in, and settles that first', async (tool, capability) => {
    let loggedIn = false;
    let onDisk = false;
    const source = fakeSource([pageless()], {
      capabilities: { visualSearch: true },
      login: async () => 'ok',
      prepare: async () => {
        loggedIn = onDisk;
      },
    });
    source.whyNot = (asked) => (loggedIn || asked !== capability ? undefined : 'it needs a login');
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    expect(text(await call(client, tool, { ref: '#1' }))).toContain('Log in with the login tool');
    onDisk = true;
    const said = text(await call(client, tool, { ref: '#1' }));
    expect(said).toBe('#1 has no page of its own to look up. Search again, or pass a page link: refs found logged in can be looked up.');
    expect([source.calls.related, source.calls.visualSearch]).toEqual([[], []]);
  });

  it('offers no login when the Source has none, and no collection when the ref names none', async () => {
    const source = fakeSource([pageless()]);
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'related', { ref: '#1' });
    expect(text(res)).toContain('#1 has no page of its own');
    expect(text(res)).not.toMatch(/log ?in|collection/i);
    expect(source.calls.related).toEqual([]);
  });

  it('an id alone is enough to look it up', async () => {
    const source = fakeSource([pageless({ id: '77' })]);
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    await call(client, 'related', { ref: '#1' });
    expect(source.calls.related).toEqual(['77']);
  });
});

describe('visual_search', () => {
  const login = { visualSearch: true };

  it('hands the Source the Ref page of a Handle, keeps its order and numbers the refs', async () => {
    const refs = ['a', 'b', 'c'].map((k) => makeRef(k));
    const source = fakeSource(refs, { capabilities: login });
    const client = await connect(await makeCtx({ sources: [source] }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'visual_search', { ref: '#2', limit: 2 });
    expect(res.isError).toBeFalsy();
    expect(source.calls.visualSearch).toEqual([{ ref: 'https://www.pinterest.com/pin/b/', opts: { limit: 2 } }]);
    const body = json(res);
    expect(body.refs.map((r: { handle: string; title: string }) => `${r.handle} ${r.title}`)).toEqual(['#1 a', '#2 b']);
    expect(body.next).toBe('2');
  });

  it('a stable Handle, a pin URL and a bare id all reach the Source', async () => {
    const source = fakeSource([makeRef('a')], { capabilities: login });
    const client = await connect(await makeCtx({ sources: [source] }));
    const first = json(await call(client, 'search', { query: 'x' }));
    await call(client, 'visual_search', { ref: first.refs[0].stable });
    await call(client, 'visual_search', { ref: ' https://www.pinterest.com/pin/777/ ' });
    await call(client, 'visual_search', { ref: '777' });
    expect(source.calls.visualSearch.map((c) => c.ref)).toEqual([
      'https://www.pinterest.com/pin/a/',
      'https://www.pinterest.com/pin/777/',
      '777',
    ]);
  });

  it('passes the crop through and takes the cursor its next hands out', async () => {
    const refs = ['a', 'b', 'c', 'd'].map((k) => makeRef(k));
    const source = fakeSource(refs, { capabilities: login });
    const client = await connect(await makeCtx({ sources: [source] }));
    const crop = { x: 0.1, y: 0.5, w: 0.4, h: 0.4 };
    const one = json(await call(client, 'visual_search', { ref: '777', crop, limit: 2 }));
    const two = json(await call(client, 'visual_search', { ref: '777', crop, limit: 2, cursor: one.next }));
    expect(two.refs.map((r: { title: string }) => r.title)).toEqual(['c', 'd']);
    expect(source.calls.visualSearch.map((c) => c.opts)).toEqual([
      { crop, limit: 2 },
      { crop, limit: 2, cursor: '2' },
    ]);
  });

  it('sheet: true also returns the contact sheet', async () => {
    const source = fakeSource([makeRef('a'), makeRef('b')], { capabilities: login });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'visual_search', { ref: '777', sheet: true });
    expect(content(res)[1]!.mimeType).toBe('image/jpeg');
  });

  it.each([
    ['x of 1', { x: 1, y: 0, w: 0.5, h: 0.5 }],
    ['a negative x', { x: -0.1, y: 0, w: 0.5, h: 0.5 }],
    ['y over 1', { x: 0, y: 1.2, w: 0.5, h: 0.5 }],
    ['a zero width', { x: 0, y: 0, w: 0, h: 0.5 }],
    ['a height over 1', { x: 0, y: 0, w: 0.5, h: 1.5 }],
    ['x + w over 1', { x: 0.7, y: 0, w: 0.4, h: 0.5 }],
    ['y + h over 1', { x: 0, y: 0.8, w: 0.5, h: 0.3 }],
    ['a missing side', { x: 0, y: 0, w: 0.5 }],
  ])('refuses a crop with %s without calling the Source', async (_why, crop) => {
    const source = fakeSource([makeRef('a')], { capabilities: login });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'visual_search', { ref: '777', crop });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('crop');
    expect(source.calls.visualSearch).toEqual([]);
  });

  it('the refusal of an out-of-image crop says what to change', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([], { capabilities: login })] }));
    const res = await call(client, 'visual_search', { ref: '777', crop: { x: 0.7, y: 0, w: 0.4, h: 0.5 } });
    expect(text(res)).toContain('x + w and y + h can be 1 at most');
  });

  it('a crop that fills the image to the edge is accepted', async () => {
    const source = fakeSource([makeRef('a')], { capabilities: login });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'visual_search', { ref: '777', crop: { x: 0.7, y: 0.6, w: 0.3, h: 0.4 } });
    expect(res.isError).toBeFalsy();
  });

  it('on a Source that is not logged in it is an error naming source and capability, and the Source is not called', async () => {
    const source = fakeSource([makeRef('a')]);
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'visual_search', { ref: '777' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('pinterest');
    expect(text(res)).toContain('visualSearch');
    expect(source.calls.visualSearch).toEqual([]);
  });

  it('says why the Source has it off, in the Source\'s own words, without calling the method', async () => {
    const source = fakeSource([makeRef('a')]);
    const asked: string[] = [];
    source.whyNot = (capability) => {
      asked.push(capability);
      return 'it needs a login: call the login tool';
    };
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'visual_search', { ref: '777' });
    expect(res.isError).toBe(true);
    expect(text(res)).toBe('pinterest cannot visualSearch: it needs a login: call the login tool');
    expect(asked).toEqual(['visualSearch']);
    expect(source.calls.visualSearch).toEqual([]);
  });

  it('a CapabilityError from the Source reaches the client with its message only', async () => {
    const source = fakeSource([makeRef('a')], { capabilities: login });
    source.visualSearch = async () => {
      throw new CapabilityError('pinterest', 'visualSearch', 'the Pinterest login was refused');
    };
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await call(client, 'visual_search', { ref: '777' });
    expect(res.isError).toBe(true);
    expect(text(res)).toBe('pinterest cannot visualSearch: the Pinterest login was refused');
  });
});
