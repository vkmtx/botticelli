import { afterEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Ref } from '../../src/core/types.js';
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
  it('filters, drops reposts, numbers, renders a Sheet and caches the search', async () => {
    const { refs, images } = fixture();
    const source = fakeSource(refs, { images });
    const client = await connect(await makeCtx({ sources: [source] }));

    const res = await call(client, 'search', { query: 'x', sheet: true });
    expect(res.isError).toBeFalsy();
    const body = json(res);
    const reasons = (body.dropped as { key: string; reason: string }[]).map((d) => d.reason);
    expect(reasons).toContain('blocked domain: etsy.com');
    expect(reasons).toContain('low-res');
    expect(reasons.some((r) => r.startsWith('repost of '))).toBe(true);
    const found = body.refs as { handle: string; stable: string; key: string }[];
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
    expect(json(got)).toMatchObject({ stable, key: found[0]!.key });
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
    expect(again.key).toBe(first.refs[2].key);
  });

  it('search limit, cursor and next with one Source', async () => {
    const refs = ['a', 'b', 'c', 'd'].map((k) => makeRef(k));
    const source = fakeSource(refs);
    const client = await connect(await makeCtx({ sources: [source] }));
    const one = json(await call(client, 'search', { query: 'x', limit: 2 }));
    expect(one.refs).toHaveLength(2);
    expect(one.next).toBe('2');
    const two = json(await call(client, 'search', { query: 'x', limit: 2, cursor: one.next }));
    expect(two.refs.map((r: { key: string }) => r.key)).toEqual(['c', 'd']);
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
    expect(two.refs.map((r: { key: string }) => r.key)).toEqual(['c', 'd']);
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
    expect(res.refs.map((r: { handle: string; key: string }) => `${r.handle} ${r.key}`)).toEqual([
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
    expect(res.refs.map((r: { key: string }) => r.key)).toEqual(['both', 'b1', 'a2']);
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
    expect(res.refs.map((r: { key: string }) => r.key)).toEqual(['pt1', 'en1']);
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
    expect(a.refs.map((r: { key: string }) => r.key)).toEqual(['tall']);
    const b = json(await call(client, 'search', { query: 'x', filters: { orientation: 'any' } }));
    expect(b.refs).toHaveLength(2);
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
    expect(json(res).refs.map((r: { key: string }) => r.key)).toEqual(['a', 'b', 'c']);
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
