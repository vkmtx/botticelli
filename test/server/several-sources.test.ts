import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { cleanup, connect, fakeSource, type FakeSourceOptions, makeCtx, makeRef, seededImage } from './helpers.js';

afterEach(cleanup);

// biome-ignore lint/suspicious/noExplicitAny: each tool returns its own shape
type Body = Record<string, any>;
async function call(client: Client, name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return { isError: Boolean(res.isError), text, body: (res.isError ? {} : JSON.parse(text)) as Body };
}

const arenaRef = (key: string, over = {}) =>
  makeRef(key, { source: 'arena', pageUrl: `https://www.are.na/block/${key}`, imageUrl: `https://i.example/arena-${key}.jpg`, ...over });

/** Pinterest first, Are.na second, each with its own host. */
async function two(pins: FakeSourceOptions = {}, blocks: FakeSourceOptions = {}) {
  const pinterest = fakeSource([makeRef('p1', { saves: 9000 }), makeRef('p2', { saves: 5000 })], { host: 'www.pinterest.com', ...pins });
  const arena = fakeSource([arenaRef('a1'), arenaRef('a2')], { id: 'arena', host: 'www.are.na', ...blocks });
  const ctx = await makeCtx({ sources: [pinterest, arena] });
  return { pinterest, arena, ctx, client: await connect(ctx) };
}

describe('a URL goes to the Source that owns it', () => {
  it.each([
    ['get', { ref: 'https://www.are.na/block/a1' }, 'get'],
    ['related', { ref: 'https://www.are.na/block/a1' }, 'related'],
    ['collection', { url: 'https://www.are.na/someone/channel' }, 'collection'],
    ['visual_search', { ref: 'https://www.are.na/block/a1' }, 'visualSearch'],
  ] as const)('%s', async (tool, args, method) => {
    const login = { capabilities: { visualSearch: true } };
    const { pinterest, arena, client } = await two(login, login);
    expect((await call(client, tool, args)).isError).toBe(false);
    expect(arena.calls[method]).toHaveLength(1);
    expect(pinterest.calls[method]).toHaveLength(0);
  });

  it('look, save and palette resolve it there too', async () => {
    const { pinterest, client } = await two();
    const ref = 'https://www.are.na/block/a1';
    expect((await call(client, 'look', { refs: [ref] })).isError).toBe(false);
    expect((await call(client, 'palette', { refs: [ref] })).isError).toBe(false);
    expect((await call(client, 'save', { refs: [ref], board: 'b' })).body.saved).toHaveLength(1);
    expect(pinterest.calls.get).toEqual([]);
  });

  it('frames resolves it there too', async () => {
    const { pinterest, arena, client } = await two();
    const res = await call(client, 'frames', { ref: 'https://www.are.na/block/a1' });
    expect(res.text).toContain('is not a video');
    expect([arena.calls.get.length, pinterest.calls.get.length]).toEqual([1, 0]);
  });

  it('an owner without the Capability is named, and no other Source is asked', async () => {
    const { pinterest, client } = await two({}, { capabilities: { related: false }, omit: ['related'] });
    const res = await call(client, 'related', { ref: 'https://www.are.na/block/a1' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('arena');
    expect(pinterest.calls.related).toEqual([]);
  });

  it('what no Source owns goes to the first one with the Capability', async () => {
    const { pinterest, client } = await two();
    await call(client, 'get', { ref: 'p1' });
    expect(pinterest.calls.get).toEqual(['p1']);
  });

  it('Pinterest owns its pages, short links and CDN, and nothing that only looks like them', () => {
    const { owns } = createPinterestSource({ transport: async () => new Response('') });
    for (const url of ['https://www.pinterest.com/pin/1/', 'br.pinterest.com/u/b/', 'https://pin.it/x', ' https://i.pinimg.com/originals/a.jpg ']) {
      expect(owns!(url), url).toBe(true);
    }
    for (const url of ['https://www.are.na/block/1', 'https://pinterest.com.evil.test/pin/1/', 'https://evilpinimg.com/a.jpg', '1128714725389331478', 'user/board']) {
      expect(owns!(url), url).toBe(false);
    }
  });
});

describe('search over several Sources', () => {
  it('Sources take turns, so save counts of one do not bury the other', async () => {
    const { client } = await two();
    const { body } = await call(client, 'search', { query: 'x' });
    expect(body.refs.map((r: Body) => r.title)).toEqual(['p1', 'a1', 'p2', 'a2']);
    expect(body.failed).toBeUndefined();
  });

  it('with several queries too, Sources take turns within each query', async () => {
    const byQuery = (id: string) => ({
      byQuery: Object.fromEntries(['a', 'b'].map((q) => [q, [0, 1].map((i) => makeRef(`${id}-${q}${i}`, { source: id }))])),
    });
    const { client } = await two(byQuery('pinterest'), byQuery('arena'));
    const { body } = await call(client, 'search', { query: ['a', 'b'], limit: 4 });
    expect(body.refs.map((r: Body) => r.title)).toEqual(['pinterest-a0', 'arena-a0', 'pinterest-b0', 'arena-b0']);
  });

  it('one query failing on the only Source leaves the other query, and says so', async () => {
    const source = fakeSource([makeRef('a1')]);
    const search = source.search.bind(source);
    source.search = async (q, o) => {
      if (q === 'b') throw new Error('boom');
      return search(q, o);
    };
    const { isError, body } = await call(await connect(await makeCtx({ sources: [source] })), 'search', { query: ['a', 'b'] });
    expect(isError).toBe(false);
    expect(body.refs.map((r: Body) => r.title)).toEqual(['a1']);
    expect(body.failed).toEqual([{ source: 'pinterest', query: 'b', error: 'boom' }]);
  });

  it('refuses a cursor with several Sources, and takes it when one is named', async () => {
    const { client } = await two();
    const refused = await call(client, 'search', { query: 'x', cursor: '1' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('one Source');
    const { body } = await call(client, 'search', { query: 'x', cursor: '1', sources: ['pinterest'] });
    expect(body.refs.map((r: Body) => r.title)).toEqual(['p2']);
  });

  it('one Source down leaves the others, and says so', async () => {
    const { arena, client } = await two();
    arena.search = async () => {
      throw new Error('Are.na answered HTTP 500');
    };
    const { isError, body } = await call(client, 'search', { query: 'x' });
    expect(isError).toBe(false);
    expect(body.refs.map((r: Body) => r.title)).toEqual(['p1', 'p2']);
    expect(body.failed).toEqual([{ source: 'arena', query: 'x', error: 'Are.na answered HTTP 500' }]);
  });

  it('every Source down is an error with the first reason', async () => {
    const { pinterest, arena, client } = await two();
    pinterest.search = async () => {
      throw new Error('first');
    };
    arena.search = async () => {
      throw new Error('second');
    };
    const res = await call(client, 'search', { query: 'x' });
    expect(res.isError).toBe(true);
    expect(res.text).toBe('first');
  });

  it('refs of two Sources with the same key stay two refs, each with its own image and Repost', async () => {
    const pin = makeRef('1', { title: 'pin' });
    const block = arenaRef('1', { title: 'block' });
    const copy = arenaRef('2', { title: 'copy of the pin' });
    const images = { [pin.imageUrl]: seededImage('pin'), [block.imageUrl]: seededImage('block'), [copy.imageUrl]: seededImage('pin') };
    const ctx = await makeCtx({ sources: [fakeSource([pin], { images }), fakeSource([block, copy], { id: 'arena', images })] });
    const { body } = await call(await connect(ctx), 'search', { query: 'x' });
    expect(body.refs.map((r: Body) => r.title)).toEqual(['pin', 'block']);
    expect(body.refs[0].palette).not.toEqual(body.refs[1].palette);
    expect(body.dropped).toEqual([{ reason: 'repost of #1', count: 1 }]);
  });
});
