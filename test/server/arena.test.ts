// The Are.na Source behind the MCP tools, next to a Pinterest that must not be asked.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeJpeg } from '../../src/pipeline/index.js';
import { createArenaSource } from '../../src/sources/arena/index.js';
import { block, channel, json, many, textBlock } from '../arena/helpers.js';
import { cleanup, connect, fakeSource, makeCtx, makeRef, seededImage } from './helpers.js';

afterEach(cleanup);

// biome-ignore lint/suspicious/noExplicitAny: each tool returns its own shape
type Body = Record<string, any>;
async function call(client: Client, name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return { isError: Boolean(res.isError), text, body: (res.isError ? {} : JSON.parse(text)) as Body };
}

async function both(items: unknown[]) {
  const api: string[] = [];
  const images: string[] = [];
  const arena = createArenaSource({
    transport: async (raw) => {
      const url = new URL(raw);
      if (url.hostname !== 'api.are.na') {
        images.push(raw);
        const key = url.hostname === 'images.are.na' ? JSON.parse(Buffer.from(url.pathname.slice(1), 'base64').toString()).key : url.pathname;
        return new Response(Buffer.from(encodeJpeg(seededImage(key), 90)), { headers: { 'content-type': 'image/jpeg' } });
      }
      api.push(url.pathname);
      const id = /^\/v3\/blocks\/(\d+)$/.exec(url.pathname)?.[1];
      if (id) return json(Number(id) === 404 ? textBlock(404) : block(Number(id)));
      if (!url.pathname.endsWith('/contents')) return json(channel());
      const page = Number(url.searchParams.get('page'));
      return json({ meta: { has_more_pages: page * 50 < items.length }, data: items.slice((page - 1) * 50, page * 50) });
    },
  });
  const pinterest = fakeSource([makeRef('p1')], { host: 'www.pinterest.com' });
  const client = await connect(await makeCtx({ sources: [pinterest, arena] }));
  return { api, images, pinterest, client };
}

const CHANNEL = 'https://www.are.na/are-na-team/arena-influences';

describe('Are.na behind the tools', () => {
  it('collection reads a channel, and the next page costs no new read while it is at hand', async () => {
    const t = await both(many(30));
    const first = await call(t.client, 'collection', { url: CHANNEL, limit: 6 });
    expect(first.body.collection).toMatchObject({ name: 'Arena Influences', url: CHANNEL, count: 126 });
    expect(first.body.refs.map((r: Body) => r.title)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `block ${n}`));
    expect(first.body.refs[0]).toMatchObject({ source: 'arena', pageUrl: 'https://www.are.na/block/1' });
    expect(first.body.refs[0].stable).toMatch(/^a:/);
    const second = await call(t.client, 'collection', { url: CHANNEL, limit: 6, cursor: first.body.next });
    expect(second.body.refs[0].title).toBe('block 7');
    expect(t.api).toHaveLength(2);
    expect(t.pinterest.calls.collection).toEqual([]);
  });

  it('a full limit with filters stays far from the 30 reads a minute', async () => {
    const t = await both(many(900, (id) => block(id, { image: { src: `https://d2w9rnfcy7mm78.cloudfront.net/${id}/original_x.jpg`, width: id % 5 ? 300 : 1200, height: 900 } })));
    const { body } = await call(t.client, 'collection', { url: CHANNEL, limit: 100 });
    expect(body.refs).toHaveLength(30);
    expect(body.next).toBeTruthy();
    expect(t.api.length).toBeLessThanOrEqual(4);
  });

  it('get, look, palette and save take a block link', async () => {
    const t = await both([]);
    const ref = 'https://www.are.na/block/7';
    expect((await call(t.client, 'get', { ref })).body).toMatchObject({ title: 'block 7', createdAt: '2020-11-23' });
    expect((await call(t.client, 'look', { refs: [ref] })).body.refs).toHaveLength(1);
    expect((await call(t.client, 'palette', { refs: [ref] })).body.refs[0].palette.length).toBeGreaterThan(0);
    expect((await call(t.client, 'save', { refs: [ref], board: 'b' })).body.saved).toHaveLength(1);
    expect(t.images).toContain('https://d2w9rnfcy7mm78.cloudfront.net/7/original_x.jpg?1');
    expect(t.api).toEqual(['/v3/blocks/7']);
    expect(t.pinterest.calls.get).toEqual([]);
  });

  it('a text block says it has no image, and an image address of Are.na is shown as it is', async () => {
    const t = await both([]);
    expect((await call(t.client, 'look', { refs: ['https://www.are.na/block/404'] })).text).toContain('has no image to show');
    expect((await call(t.client, 'look', { refs: ['https://d2w9rnfcy7mm78.cloudfront.net/8/a.jpg'] })).isError).toBe(false);
  });

  it('search leaves Are.na out, and says why when it is named', async () => {
    const t = await both([]);
    const plain = await call(t.client, 'search', { query: 'poster' });
    expect(plain.body.refs.map((r: Body) => r.source)).toEqual(['pinterest']);
    expect(plain.body.failed).toBeUndefined();
    const named = await call(t.client, 'search', { query: 'poster', sources: ['arena'] });
    expect(named.isError).toBe(true);
    expect(named.text).toContain('Premium');
    const related = await call(t.client, 'related', { ref: 'https://www.are.na/block/7' });
    expect(related.text).toContain('arena cannot related');
    expect(t.api).toEqual([]);
  });
});
