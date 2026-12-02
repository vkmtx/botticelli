// Regression tests for the reviewed Pinterest behaviours: paging, lookup, extraction,
// downloads, short links and the small rules around them. Every test goes through the
// public seam: createPinterestSource with a fake Transport, or extractRefs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { extractRefs } from '../../src/sources/pinterest/extract.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { encodeCursor, img, json, resourceName, rr, tmpFile } from './helpers.js';

afterEach(() => vi.useRealTimers());

const pin = (id: string, over: Record<string, unknown> = {}) => ({ type: 'pin', id, images: { orig: img(`h${id}`) }, ...over });

type Reply = Response | (() => Response);
/** Replies per resource name, in order; the last one repeats. Records every request. */
function fake(table: Record<string, Reply[]>) {
  const calls: string[] = [];
  const urls: string[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const counts: Record<string, number> = {};
  const transport: Transport = async (url, init) => {
    const name = resourceName(url);
    calls.push(name);
    urls.push(url);
    inits.push(init);
    const list = table[name];
    if (!list) return json({ resource_response: { error: { message: 'Not found' } } }, 404);
    const i = Math.min(counts[name] ?? 0, list.length - 1);
    counts[name] = (counts[name] ?? 0) + 1;
    const r = list[i]!;
    if (typeof r === 'function') return r();
    return new Response(await r.clone().text(), { status: r.status, headers: r.headers });
  };
  return { transport, calls, urls, inits, src: createPinterestSource({ transport, registryFile: tmpFile() }) };
}

describe('paging', () => {
  // 1
  it('a page with no new refs but a valid bookmark is not the end of the feed', async () => {
    const byBookmark: Record<string, Response> = {
      '': json(rr([pin('1'), pin('2'), pin('3')], 'b1')),
      b1: json(rr([pin('1'), pin('2'), pin('3')], 'b2')),
      b2: json(rr([pin('10'), pin('11'), pin('12')], '-end-')),
    };
    const asked: string[] = [];
    const transport: Transport = async (url) => {
      const bm = (JSON.parse(new URL(url).searchParams.get('data')!).options.bookmarks ?? [''])[0] as string;
      asked.push(bm);
      return new Response(await byBookmark[bm]!.clone().text(), { status: 200 });
    };
    const f = { src: createPinterestSource({ transport, registryFile: tmpFile() }) };
    vi.useFakeTimers();
    const p = f.src.search('cats', { limit: 6 });
    await vi.runAllTimersAsync();
    expect((await p).refs.map((r) => r.id)).toEqual(['1', '2', '3', '10', '11', '12']);
  });

  // 2
  it('a cursor whose skip is past the re-fetched page follows that page\'s next bookmark', async () => {
    const f = fake({
      BaseSearchResource: [json(rr([pin('1'), pin('2'), pin('3')], 'b2')), json(rr([pin('4'), pin('5'), pin('6')], '-end-'))],
    });
    const page = await f.src.search('cats', { limit: 10, cursor: encodeCursor({ bm: 'b1', skip: 5 }) });
    expect(page.refs.map((r) => r.id)).toEqual(['4', '5', '6']);
    expect(page.next).toBeUndefined();
  });

  // 3
  it('the early -end- re-read does not happen once the limit is already met', async () => {
    const f = fake({
      BoardResource: [json(rr({ id: '555', name: 'B', pin_count: 50 }))],
      BoardFeedResource: [json(rr(Array.from({ length: 30 }, (_, i) => pin(String(i + 1))), '-end-'))],
    });
    const page = await f.src.collection!('https://www.pinterest.com/u/b/', { limit: 5 });
    expect(page.refs).toHaveLength(5);
    expect(f.calls.filter((c) => c === 'BoardFeedResource')).toHaveLength(1);
  });

  // A
  it.each(['video', 'image'] as const)('the early -end- re-read ignores a feed that ends normally under media: %s', async (media) => {
    const video = (n: number) =>
      pin(String(n), { videos: { video_list: { V_720P: { url: `https://v1.pinimg.com/videos/mc/720p/a/b/c/${n}.mp4` } } } });
    const pins = Array.from({ length: 20 }, (_, i) => (i < 2 ? video(i + 1) : pin(String(i + 1))));
    const f = fake({
      BoardResource: [json(rr({ id: '555', name: 'B', pin_count: 20 }))],
      BoardFeedResource: [json(rr(pins, '-end-'))],
    });
    const page = await f.src.collection!('https://www.pinterest.com/u/b/', { limit: 25, media });
    expect(page.refs).toHaveLength(media === 'video' ? 2 : 18);
    expect(f.calls.filter((c) => c === 'BoardFeedResource')).toHaveLength(1);
  });

  // A, second half: a real early end is still recovered under a media filter
  it.each([
    ['video', 10],
    ['image', 40],
  ] as const)('a real early -end- is re-read under media: %s, measured by the raw feed', async (media, expected) => {
    const video = (n: number) =>
      pin(String(n), { videos: { video_list: { V_720P: { url: `https://v1.pinimg.com/videos/mc/720p/a/b/c/${n}.mp4` } } } });
    const all = Array.from({ length: 50 }, (_, i) => (i % 5 === 0 ? video(i + 1) : pin(String(i + 1))));
    const f = fake({
      BoardResource: [json(rr({ id: '555', name: 'B', pin_count: 50 }))],
      BoardFeedResource: [json(rr(all.slice(0, 5), '-end-')), json(rr(all, '-end-'))],
    });
    vi.useFakeTimers();
    const p = f.src.collection!('https://www.pinterest.com/u/b/', { limit: 100, media });
    await vi.runAllTimersAsync();
    expect((await p).refs).toHaveLength(expected);
    expect(f.calls.filter((c) => c === 'BoardFeedResource')).toHaveLength(2);
  });

  // distinct pins, not raw items: ads and typed objects do not make a truncated feed look whole
  it('a truncated board feed padded with ads and typed objects is still re-read', async () => {
    const real = (n: number) => Array.from({ length: n }, (_, i) => pin(String(i + 1)));
    const ads = Array.from({ length: 5 }, (_, i) => pin(String(900 + i), { is_promoted: true }));
    const f = fake({
      BoardResource: [json(rr({ id: '555', name: 'B', pin_count: 50 }))],
      BoardFeedResource: [
        json(rr([...real(40), ...ads, { type: 'story', id: 's1' }], '-end-')),
        json(rr(real(50), '-end-')),
      ],
    });
    vi.useFakeTimers();
    const p = f.src.collection!('https://www.pinterest.com/u/b/', { limit: 100 });
    await vi.runAllTimersAsync();
    expect((await p).refs).toHaveLength(50);
    expect(f.calls.filter((c) => c === 'BoardFeedResource')).toHaveLength(2);
  });

  it('a truncated board feed whose earlier pages replayed pins is still re-read', async () => {
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => pin(String(a + i)));
    const byBookmark: Record<string, Response[]> = {
      '': [json(rr(range(1, 25), 'b1'))],
      b1: [json(rr(range(1, 25), 'b2'))],
      b2: [json(rr(range(26, 30), '-end-')), json(rr(range(26, 50), '-end-'))],
    };
    const used: Record<string, number> = {};
    const transport: Transport = async (url) => {
      if (resourceName(url) === 'BoardResource') return json(rr({ id: '555', name: 'B', pin_count: 50 }));
      const bm = (JSON.parse(new URL(url).searchParams.get('data')!).options.bookmarks ?? [''])[0] as string;
      const list = byBookmark[bm]!;
      const r = list[Math.min(used[bm] ?? 0, list.length - 1)]!;
      used[bm] = (used[bm] ?? 0) + 1;
      return new Response(await r.clone().text(), { status: 200 });
    };
    const src = createPinterestSource({ transport, registryFile: tmpFile() });
    vi.useFakeTimers();
    const p = src.collection!('https://www.pinterest.com/u/b/', { limit: 100 });
    await vi.runAllTimersAsync();
    expect((await p).refs).toHaveLength(50);
    expect(used.b2).toBe(2);
  });

  it('the early -end- re-read does not happen on a call with a cursor', async () => {
    const f = fake({
      BoardResource: [json(rr({ id: '555', name: 'B', pin_count: 50 }))],
      BoardFeedResource: [json(rr([pin('1'), pin('2')], '-end-'))],
    });
    await f.src.collection!('https://www.pinterest.com/u/b/', { limit: 25, cursor: encodeCursor({ skip: 0 }) });
    expect(f.calls.filter((c) => c === 'BoardFeedResource')).toHaveLength(1);
  });
});

describe('get', () => {
  const promoted = () => json(rr(pin('123', { is_promoted: true })));

  // 4
  it('returns a promoted pin asked for by id', async () => {
    const f = fake({ PinResource: [promoted()] });
    expect((await f.src.get!('123')).id).toBe('123');
  });

  it('keeps up to 2000 characters of description on a lookup, as docs/tools.md says', async () => {
    const f = fake({ PinResource: [json(rr(pin('123', { description: 'd'.repeat(2500) })))] });
    const ref = await f.src.get!('123');
    expect(ref.description).toBe(`${'d'.repeat(1999)}…`);
  });

  it('still drops promoted pins in search, related and collection', async () => {
    const feed = () => json(rr([pin('1', { is_promoted: true }), pin('2')], '-end-'));
    const f = fake({
      BaseSearchResource: [feed()],
      RelatedPinFeedResource: [feed()],
      BoardResource: [json(rr({ id: '9', name: 'B' }))],
      BoardFeedResource: [feed()],
    });
    expect((await f.src.search('x')).refs.map((r) => r.id)).toEqual(['2']);
    expect((await f.src.related!('123')).refs.map((r) => r.id)).toEqual(['2']);
    expect((await f.src.collection!('u/b')).refs.map((r) => r.id)).toEqual(['2']);
  });
});

describe('extraction', () => {
  const one = (over: Record<string, unknown>) => extractRefs([pin('1', over)]).refs[0]!;

  // 5
  it('saves: aggregated saves when positive, else repin_count when positive, else nothing', () => {
    const stats = (saves: unknown) => ({ aggregated_pin_data: { aggregated_stats: { saves } } });
    expect(one({ ...stats(120), repin_count: 5 }).saves).toBe(120);
    expect(one({ ...stats(0), repin_count: 5 }).saves).toBe(5);
    expect(one({ ...stats('many'), repin_count: 5 }).saves).toBe(5);
    expect(one({ repin_count: 7 }).saves).toBe(7);
    expect(one({ ...stats(0), repin_count: 0 }).saves).toBeUndefined();
    expect(one({ repin_count: 0 }).saves).toBeUndefined();
    expect(one({}).saves).toBeUndefined();
  });

  // 6
  it('a hashtag wall moves after the prose and keeps its first five tags', () => {
    expect(one({ description: '#ui #ux #app #web #mobile #design Calm dashboard' }).description).toBe(
      'Calm dashboard #ui #ux #app #web #mobile'
    );
    expect(one({ description: 'Calm #ui dashboard #ux #app #web #mobile #design end' }).description).toBe(
      'Calm dashboard end #ui #ux #app #web #mobile'
    );
  });

  // B
  it('tags keep their punctuation and leave no fragments behind', () => {
    expect(one({ description: 'Love this #ui, #ux, #web, #app, #design, #mobile' }).description).toBe(
      'Love this #ui, #ux, #web, #app, #design,'
    );
    expect(one({ description: '#mid-century #boho #ux #app #web #mobile Living room' }).description).toBe(
      'Living room #mid-century #boho #ux #app #web'
    );
  });

  it('a # inside a word is not a tag', () => {
    expect(one({ description: 'C# and F# #a #b #c #d #e' }).description).toBe('C# and F# #a #b #c #d #e');
    expect(one({ description: 'C# F# #a #b #c #d #e #f' }).description).toBe('C# F# #a #b #c #d #e');
  });

  it('five tags or fewer stay where they are', () => {
    expect(one({ description: '#ui Calm #ux dashboard #app #web #mobile' }).description).toBe('#ui Calm #ux dashboard #app #web #mobile');
    expect(one({ description: 'Calm dashboard #ui #ux' }).description).toBe('Calm dashboard #ui #ux');
  });

  // 7
  it('skips any typed non-pin object with its inner pins, with or without an id, and counts it as raw', () => {
    const inner = pin('77');
    const body = [
      { type: 'story', pages: [{ blocks: [inner] }] },
      { type: 'board', id: 'b1', pins: [inner] },
      { type: 'user', username: 'x', pins: [inner] },
      pin('5'),
    ];
    const out = extractRefs(body);
    expect(out.refs.map((r) => r.id)).toEqual(['5']);
    expect(out.raw).toBe(4);
  });

  // 8
  it('caps title at 140, description at 160, altText at 200 and the board name at 280, with an ellipsis', () => {
    const r = one({
      title: 't'.repeat(300),
      description: 'd'.repeat(300),
      auto_alt_text: 'a'.repeat(300),
      board: { url: '/u/b/', name: 'n'.repeat(500) },
    });
    expect(r.title).toBe(`${'t'.repeat(139)}…`);
    expect(r.description).toBe(`${'d'.repeat(159)}…`);
    expect(r.altText).toBe(`${'a'.repeat(199)}…`);
    expect(r.collection?.name).toBe(`${'n'.repeat(279)}…`);
  });

  it('text at or under its cap is left alone', () => {
    const r = one({ title: 't'.repeat(140), description: 'd'.repeat(160), alt_text: 'a'.repeat(200) });
    expect(r.title).toBe('t'.repeat(140));
    expect(r.description).toBe('d'.repeat(160));
    expect(r.altText).toBe('a'.repeat(200));
  });

  it('clip never cuts a surrogate pair', () => {
    const r = one({ title: `${'t'.repeat(138)}😀${'x'.repeat(20)}` });
    // 138 chars + an emoji (2 UTF-16 units) crosses the 139-char cut: the emoji goes whole or not at all
    expect(r.title).toBe(`${'t'.repeat(138)}😀…`);
    const r2 = one({ title: `${'t'.repeat(139)}😀${'x'.repeat(20)}` });
    expect(r2.title).toBe(`${'t'.repeat(139)}…`);
    expect(r2.title).not.toMatch(/[\ud800-\udfff]/);
  });

  it('altText falls back to seo_alt_text when alt_text is absent', () => {
    expect(one({ seo_alt_text: 'seo words' }).altText).toBe('seo words');
    expect(one({ alt_text: 'plain', seo_alt_text: 'seo words' }).altText).toBe('plain');
  });

  it('caps the board name of a collection too', async () => {
    const f = fake({
      BoardResource: [json(rr({ id: '9', name: 'n'.repeat(500) }))],
      BoardFeedResource: [json(rr([pin('1')], '-end-'))],
    });
    const page = await f.src.collection!('u/b');
    expect(page.collection.name).toBe(`${'n'.repeat(279)}…`);
    expect(page.refs[0]!.collection?.name).toBe(`${'n'.repeat(279)}…`);
  });
});

describe('collection description', () => {
  // C
  it('is capped at 280 characters with an ellipsis', async () => {
    const f = fake({
      BoardResource: [json(rr({ id: '9', name: 'B', description: 'd'.repeat(500) }))],
      BoardFeedResource: [json(rr([pin('1')], '-end-'))],
    });
    expect((await f.src.collection!('u/b')).collection.description).toBe(`${'d'.repeat(279)}…`);
  });
});

describe('downloads', () => {
  const ORIGINAL = 'https://i.pinimg.com/originals/aa/bb/cc/hash.jpg';

  function cdn(answer: (url: string) => Response) {
    const asked: string[] = [];
    const sent: Record<string, string>[] = [];
    const transport: Transport = async (url, init) => {
      asked.push(url);
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()));
      return answer(url);
    };
    return { asked, sent, src: createPinterestSource({ transport, registryFile: tmpFile() }) };
  }
  const ok = (type: string) => new Response(new Uint8Array(4), { status: 200, headers: { 'content-type': type } });

  // 9
  it('sends a Pinterest Referer on image and video downloads', async () => {
    const t = cdn(() => ok('image/jpeg'));
    await t.src.fetchImage(ORIGINAL, 'original');
    expect(t.sent[0]!.referer).toBe('https://www.pinterest.com/');

    const v = cdn(() => ok('video/mp4'));
    await v.src.fetchVideo('https://v1.pinimg.com/videos/mc/720p/aa/bb/cc/x.mp4');
    expect(v.sent[0]!.referer).toBe('https://www.pinterest.com/');
  });

  // 10
  it('a _RS size segment takes part in the rendition ladder', async () => {
    const t = cdn((url) => (url.includes('/474x/') ? ok('image/jpeg') : new Response('no', { status: 403 })));
    const got = await t.src.fetchImage('https://i.pinimg.com/170x_RS/aa/bb/cc/hash.jpg', 'thumb');
    expect(t.asked).toEqual([
      'https://i.pinimg.com/236x/aa/bb/cc/hash.jpg',
      'https://i.pinimg.com/474x/aa/bb/cc/hash.jpg',
    ]);
    expect(got.url).toBe('https://i.pinimg.com/474x/aa/bb/cc/hash.jpg');
  });

  // 11
  it('a video rendition that answers with a non-video type steps down to the next width', async () => {
    const base = 'https://v1.pinimg.com/videos/iht/hls/6e/90/b3/abc';
    const t = cdn((url) => (url.endsWith('_360w.cmfv') ? ok('video/mp4') : ok('text/html')));
    const v = await t.src.fetchVideo(`${base}_720w.cmfv`);
    expect(t.asked).toEqual([`${base}_720w.cmfv`, `${base}_540w.cmfv`, `${base}_360w.cmfv`]);
    expect(v.url).toBe(`${base}_360w.cmfv`);
  });

  it('throws after the last rendition, and octet-stream is not a video', async () => {
    const base = 'https://v1.pinimg.com/videos/iht/hls/6e/90/b3/abc';
    const t = cdn(() => ok('application/octet-stream'));
    await expect(t.src.fetchVideo(`${base}_720w.cmfv`)).rejects.toBeInstanceOf(SourceError);
    expect(t.asked).toHaveLength(3);
  });
});

describe('short links', () => {
  const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

  // 12
  it('retries a 429 or 5xx hop twice, waiting 1 s then 2 s', async () => {
    vi.useFakeTimers();
    const hops: number[] = [];
    const f = fake({ PinResource: [json(rr(pin('123')))] });
    const transport: Transport = async (url, init) => {
      if (new URL(url).host === 'pin.it') {
        hops.push(Date.now());
        return hops.length === 1 ? new Response('busy', { status: 429 }) : hops.length === 2 ? new Response('down', { status: 503 }) : redirect('https://www.pinterest.com/pin/123/');
      }
      return f.transport(url, init);
    };
    const src = createPinterestSource({ transport, registryFile: tmpFile() });
    const p = src.get!('https://pin.it/x');
    await vi.runAllTimersAsync();
    expect((await p).id).toBe('123');
    expect(hops).toHaveLength(3);
    expect(hops[1]! - hops[0]!).toBe(1000);
    expect(hops[2]! - hops[1]!).toBe(2000);
  });

  it('a hop may pass through a regional Pinterest host', async () => {
    const f = fake({ PinResource: [json(rr(pin('123')))] });
    const seen: string[] = [];
    const transport: Transport = async (url, init) => {
      const host = new URL(url).host;
      if (host === 'pin.it') return redirect('https://www.pinterest.fr/url_shortener/x/redirect/');
      if (host === 'www.pinterest.fr') {
        seen.push(url);
        return redirect('https://br.pinterest.com/pin/123/');
      }
      return f.transport(url, init);
    };
    const src = createPinterestSource({ transport, registryFile: tmpFile() });
    expect((await src.get!('https://pin.it/x')).id).toBe('123');
    expect(seen).toEqual(['https://www.pinterest.fr/url_shortener/x/redirect/']);
  });

  it('still refuses a non-Pinterest hop after a regional one', async () => {
    const transport: Transport = async (url) =>
      new URL(url).host === 'pin.it' ? redirect('https://www.pinterest.fr/x/') : redirect('https://evil.example/pin/123/');
    const src = createPinterestSource({ transport, registryFile: tmpFile() });
    await expect(src.get!('https://pin.it/x')).rejects.toBeInstanceOf(RefusedError);
  });
});

describe('small rules', () => {
  // 13
  it('refuses an empty or blank search query without a request', async () => {
    const f = fake({});
    await expect(f.src.search('')).rejects.toBeInstanceOf(RefusedError);
    await expect(f.src.search('   ')).rejects.toBeInstanceOf(RefusedError);
    expect(f.calls).toEqual([]);
  });

  it('a cookie the server expires is no longer sent', async () => {
    const seen: (string | null)[] = [];
    let n = 0;
    const transport: Transport = async (url, init) => {
      seen.push(new Headers(init?.headers).get('cookie'));
      n++;
      const res = json(rr([pin(String(n))], n >= 4 ? '-end-' : `b${n}`));
      if (n === 1) {
        res.headers.append('set-cookie', 'csrftoken=tok; Path=/');
        res.headers.append('set-cookie', '_pinterest_sess=abc; Path=/');
      }
      if (n === 2) res.headers.append('set-cookie', '_pinterest_sess=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/');
      if (n === 3) res.headers.append('set-cookie', 'csrftoken=tok; Max-Age=0; Path=/');
      void url;
      return res;
    };
    const src = createPinterestSource({ transport, registryFile: tmpFile() });
    await src.search('cats', { limit: 10 });
    expect(seen[0]).toBeNull();
    expect(seen[1]).toBe('csrftoken=tok; _pinterest_sess=abc');
    expect(seen[2]).toBe('csrftoken=tok');
    expect(seen[3]).toBeNull();
  });
});
