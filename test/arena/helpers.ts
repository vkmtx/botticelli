import fs from 'node:fs';
import type { Transport } from '../../src/core/types.js';
import { createArenaSource } from '../../src/sources/arena/index.js';

// biome-ignore lint/suspicious/noExplicitAny: fixture JSON is untyped; callers pass it to typed parsers
export const fixture = (name: string): any =>
  JSON.parse(fs.readFileSync(new URL(`../fixtures/arena/${name}`, import.meta.url), 'utf8'));

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const CDN = 'https://d2w9rnfcy7mm78.cloudfront.net';

/** An image block the way the API gives one, with only what the adapter reads. */
export const block = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  type: 'Image',
  base_type: 'Block',
  title: `block ${id}`,
  state: 'available',
  visibility: 'public',
  created_at: '2020-11-23T07:48:34Z',
  image: { src: `${CDN}/${id}/original_x.jpg?1`, width: 1200, height: 900, content_type: 'image/jpeg' },
  ...over,
});
export const textBlock = (id: number) => block(id, { type: 'Text', image: undefined });

export const channel = (over: Record<string, unknown> = {}) => ({ ...fixture('channel.json'), ...over });

export interface Seen {
  url: URL;
  init: RequestInit | undefined;
}

/** An Are.na with one channel cut in pages of 50, as the adapter asks for them. */
export function site(items: unknown[], answer?: (url: URL, n: number) => Response | Promise<Response> | undefined) {
  const seen: Seen[] = [];
  const transport: Transport = async (raw, init) => {
    const url = new URL(raw);
    seen.push({ url, init });
    const special = await answer?.(url, seen.length);
    if (special) return special;
    if (url.pathname.endsWith('/contents')) {
      const per = Number(url.searchParams.get('per'));
      const page = Number(url.searchParams.get('page'));
      return json({ meta: { current_page: page, per_page: per, has_more_pages: page * per < items.length }, data: items.slice((page - 1) * per, page * per) });
    }
    if (url.pathname.startsWith('/v3/channels/')) return json(channel());
    return json(fixture('not-found.json'), 404);
  };
  const pagesRead = () => seen.filter((s) => s.url.pathname.endsWith('/contents')).map((s) => Number(s.url.searchParams.get('page')));
  return { seen, pagesRead, src: createArenaSource({ transport }) };
}

export const many = (n: number, make: (id: number) => unknown = block) => Array.from({ length: n }, (_, i) => make(i + 1));
