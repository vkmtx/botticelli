import { describe, expect, it } from 'vitest';
import { RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { tmpFile } from './helpers.js';

const ORIGINAL = 'https://i.pinimg.com/originals/aa/bb/cc/hash.png';

/** Answers only the URLs in `ok`; anything else is a 403. Records every URL asked for. */
function cdn(ok: Record<string, { type?: string; size?: number; headers?: Record<string, string> }>) {
  const asked: string[] = [];
  const transport: Transport = async (url) => {
    asked.push(url);
    const hit = ok[url];
    if (!hit) return new Response('denied', { status: 403, headers: { 'content-type': 'text/html' } });
    return new Response(new Uint8Array(hit.size ?? 4), {
      status: 200,
      headers: { 'content-type': hit.type ?? 'image/jpeg', ...hit.headers },
    });
  };
  return { transport, asked, src: createPinterestSource({ transport, registryFile: tmpFile() }) };
}

describe('fetchImage', () => {
  it.each([
    ['plain http', 'http://i.pinimg.com/originals/aa/bb/cc/x.jpg'],
    ['another host', 'https://example.com/originals/aa/bb/cc/x.jpg'],
    ['a lookalike host', 'https://evilpinimg.com/originals/aa/bb/cc/x.jpg'],
    ['a host that only contains pinimg.com', 'https://pinimg.com.evil.test/x.jpg'],
    ['garbage', 'not a url'],
  ])('refuses %s', async (_n, url) => {
    const t = cdn({});
    await expect(t.src.fetchImage(url, 'thumb')).rejects.toBeInstanceOf(RefusedError);
    expect(t.asked).toEqual([]);
  });

  it('accepts any *.pinimg.com host', async () => {
    const url = 'https://s.pinimg.com/originals/aa/bb/cc/x.jpg';
    const t = cdn({ [url]: {} });
    expect((await t.src.fetchImage(url, 'original')).url).toBe(url);
  });

  it('maps sizes to renditions, and resized renditions of a PNG are .jpg', async () => {
    const thumb = 'https://i.pinimg.com/236x/aa/bb/cc/hash.jpg';
    const t = cdn({ [thumb]: { type: 'image/jpeg; charset=x', size: 7 } });
    const img = await t.src.fetchImage(ORIGINAL, 'thumb');
    expect(img.url).toBe(thumb);
    expect(img.mimeType).toBe('image/jpeg');
    expect(img.bytes).toBeInstanceOf(Uint8Array);
    expect(img.bytes.byteLength).toBe(7);
    expect(t.asked).toEqual([thumb]);

    for (const [size, rendition] of [['medium', '474x'], ['large', '1200x']] as const) {
      const u = `https://i.pinimg.com/${rendition}/aa/bb/cc/hash.jpg`;
      expect((await cdn({ [u]: {} }).src.fetchImage(ORIGINAL, size)).url).toBe(u);
    }
    expect((await cdn({ [ORIGINAL]: { type: 'image/png' } }).src.fetchImage(ORIGINAL, 'original')).url).toBe(ORIGINAL);
  });

  it('falls back to the next larger rendition, then to the url as given', async () => {
    const r = (s: string) => `https://i.pinimg.com/${s}/aa/bb/cc/hash.jpg`;
    const a = cdn({ [r('736x')]: {} });
    expect((await a.src.fetchImage(ORIGINAL, 'thumb')).url).toBe(r('736x'));
    expect(a.asked).toEqual([r('236x'), r('474x'), r('736x')]);

    const b = cdn({ [ORIGINAL]: { type: 'image/png' } });
    expect((await b.src.fetchImage(ORIGINAL, 'large')).url).toBe(ORIGINAL);
    expect(b.asked).toEqual([r('1200x'), r('736x'), ORIGINAL]);

    // a small image has no 1200x: large is then what it was before
    const c = cdn({ [r('736x')]: {} });
    expect((await c.src.fetchImage(ORIGINAL, 'large')).url).toBe(r('736x'));
  });

  it('a url that is not on a size path is fetched as given', async () => {
    const odd = 'https://i.pinimg.com/avatars/x_75.jpg';
    const t = cdn({ [odd]: {} });
    expect((await t.src.fetchImage(odd, 'thumb')).url).toBe(odd);
    expect(t.asked).toEqual([odd]);
  });

  it('fails with a SourceError when no rendition answers', async () => {
    const err = await cdn({}).src.fetchImage(ORIGINAL, 'thumb').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as SourceError).status).toBe(403);
  });

  it('refuses responses over 30 MB, by content-length', async () => {
    const url = 'https://i.pinimg.com/236x/aa/bb/cc/hash.jpg';
    const t = cdn({ [url]: { headers: { 'content-length': String(31 * 1024 * 1024) } } });
    await expect(t.src.fetchImage(ORIGINAL, 'thumb')).rejects.toBeInstanceOf(RefusedError);
  });

  it('refuses a body over 30 MB even without a content-length', async () => {
    const url = 'https://i.pinimg.com/236x/aa/bb/cc/hash.jpg';
    const t = cdn({ [url]: { size: 30 * 1024 * 1024 + 1 } });
    await expect(t.src.fetchImage(ORIGINAL, 'thumb')).rejects.toBeInstanceOf(RefusedError);
  });

  it('refuses a successful response that is not an image', async () => {
    const url = 'https://i.pinimg.com/236x/aa/bb/cc/hash.jpg';
    const t = cdn({ [url]: { type: 'text/html' } });
    await expect(t.src.fetchImage(ORIGINAL, 'thumb')).rejects.toBeInstanceOf(RefusedError);
  });
});

describe('fetchVideo', () => {
  const mp4 = 'https://v1.pinimg.com/videos/mc/720p/aa/bb/cc/x.mp4';

  it('downloads an MP4 from pinimg', async () => {
    const t = cdn({ [mp4]: { type: 'video/mp4', size: 9 } });
    const v = await t.src.fetchVideo(mp4);
    expect(v).toMatchObject({ url: mp4, mimeType: 'video/mp4' });
    expect(v.bytes.byteLength).toBe(9);
  });

  it('refuses other hosts and HLS playlists', async () => {
    const t = cdn({});
    await expect(t.src.fetchVideo('https://example.com/x.mp4')).rejects.toBeInstanceOf(RefusedError);
    await expect(t.src.fetchVideo('https://v1.pinimg.com/videos/mc/hls/a/b/c/x.m3u8')).rejects.toBeInstanceOf(RefusedError);
    expect(t.asked).toEqual([]);
  });

  it('steps a _720w.cmfv down to a smaller rendition', async () => {
    const small = 'https://v1.pinimg.com/videos/iht/hls/6e/90/b3/abc_540w.cmfv';
    const t = cdn({ [small]: { type: 'video/mp4' } });
    const v = await t.src.fetchVideo('https://v1.pinimg.com/videos/iht/hls/6e/90/b3/abc_720w.cmfv');
    expect(v.url).toBe(small);
    expect(t.asked).toHaveLength(2);
  });

  it('refuses a video over 200 MB and a non-video response', async () => {
    const big = cdn({ [mp4]: { type: 'video/mp4', headers: { 'content-length': String(201 * 1024 * 1024) } } });
    await expect(big.src.fetchVideo(mp4)).rejects.toBeInstanceOf(RefusedError);
    const html = cdn({ [mp4]: { type: 'text/html' } });
    await expect(html.src.fetchVideo(mp4)).rejects.toBeInstanceOf(SourceError);
  });
});
