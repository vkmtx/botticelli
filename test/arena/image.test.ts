import { describe, expect, it } from 'vitest';
import { RefusedError, SourceError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createArenaSource } from '../../src/sources/arena/index.js';
import { fixture } from './helpers.js';

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const { image } = fixture('block-image.json');
const ORIGINAL: string = image.src;
/** The addresses the API itself gives for each size. */
const at = { 400: image.small.src, 800: image.small.src_2x, 1200: image.medium.src, 1800: image.large.src } as Record<number, string>;

function cdn(ok: Record<string, { type?: string; bytes?: number[]; size?: number; headers?: Record<string, string> }>) {
  const asked: string[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const transport: Transport = async (url, init) => {
    asked.push(url);
    inits.push(init);
    const hit = ok[url];
    if (!hit) return new Response('denied', { status: 403 });
    const body = new Uint8Array(hit.size ?? (hit.bytes ?? JPEG).length);
    body.set(hit.bytes ?? JPEG);
    return new Response(body, { headers: { 'content-type': hit.type ?? 'image/jpeg', ...hit.headers } });
  };
  return { asked, inits, src: createArenaSource({ transport }) };
}

describe('fetchImage', () => {
  it.each([
    ['plain http', 'http://images.are.na/x'],
    ['another host', 'https://example.com/x.jpg'],
    ['another CloudFront site', 'https://d111111abcdef8.cloudfront.net/x.jpg'],
    ['a lookalike host', 'https://images.are.na.evil.test/x'],
    ['the pages of the site', 'https://www.are.na/block/1'],
    ['another port', 'https://images.are.na:8443/x'],
    ['a user name', 'https://a@images.are.na/x'],
    ['garbage', 'not a url'],
  ])('refuses %s before any request', async (_n, url) => {
    const t = cdn({});
    await expect(t.src.fetchImage(url, 'thumb')).rejects.toBeInstanceOf(RefusedError);
    expect(t.asked).toEqual([]);
  });

  it.each([
    ['thumb', 400],
    ['medium', 800],
    ['large', 1800],
  ] as const)('%s asks for the same address the API gives for %i px', async (size, side) => {
    const t = cdn({ [at[side]!]: {} });
    expect(await t.src.fetchImage(ORIGINAL, size)).toMatchObject({ url: at[side], mimeType: 'image/jpeg' });
    expect(t.asked).toEqual([at[side]]);
  });

  it('original is the file itself', async () => {
    const t = cdn({ [ORIGINAL]: {} });
    expect((await t.src.fetchImage(ORIGINAL, 'original')).url).toBe(ORIGINAL);
    expect(t.asked).toEqual([ORIGINAL]);
  });

  it('asks for JPEG or PNG, which is all the pipeline decodes, and follows no redirect', async () => {
    const t = cdn({ [at[400]!]: {} });
    await t.src.fetchImage(ORIGINAL, 'thumb');
    expect(new Headers(t.inits[0]!.headers).get('accept')).toBe('image/jpeg,image/png');
    expect(t.inits[0]!.redirect).toBe('error');
  });

  it('the bytes decide the type: a WebP original comes resized as a JPEG still labelled WebP', async () => {
    const t = cdn({ [at[400]!]: { type: 'image/webp' } });
    expect((await t.src.fetchImage(ORIGINAL, 'thumb')).mimeType).toBe('image/jpeg');
  });

  it('falls back to the other sizes, then to the original', async () => {
    const t = cdn({ [ORIGINAL]: {} });
    expect((await t.src.fetchImage(ORIGINAL, 'thumb')).url).toBe(ORIGINAL);
    expect(t.asked).toEqual([at[400], at[800], ORIGINAL]);
  });

  it('a GIF has no smaller sizes, so it is fetched as it is', async () => {
    const gif = 'https://d2w9rnfcy7mm78.cloudfront.net/12664/original_x.gif?1';
    const t = cdn({ [gif]: { type: 'image/gif', bytes: [...Buffer.from('GIF89a')] } });
    expect((await t.src.fetchImage(gif, 'thumb')).mimeType).toBe('image/gif');
    expect(t.asked).toEqual([gif]);
  });

  it('a resized address is fetched as given', async () => {
    const t = cdn({ [at[1200]!]: {} });
    expect((await t.src.fetchImage(at[1200]!, 'thumb')).url).toBe(at[1200]);
    expect(t.asked).toEqual([at[1200]]);
  });

  it('fails with a SourceError when nothing answers, without the long address', async () => {
    const err = await cdn({}).src.fetchImage(ORIGINAL, 'thumb').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as SourceError).status).toBe(403);
  });

  it('refuses what is not an image, and more than 30 MB', async () => {
    const html = cdn({ [ORIGINAL]: { type: 'text/html', bytes: [60, 33] } });
    await expect(html.src.fetchImage(ORIGINAL, 'original')).rejects.toBeInstanceOf(RefusedError);
    const declared = cdn({ [ORIGINAL]: { headers: { 'content-length': String(31 * 1024 * 1024) } } });
    await expect(declared.src.fetchImage(ORIGINAL, 'original')).rejects.toBeInstanceOf(RefusedError);
    const silent = cdn({ [ORIGINAL]: { size: 30 * 1024 * 1024 + 1 } });
    await expect(silent.src.fetchImage(ORIGINAL, 'original')).rejects.toBeInstanceOf(RefusedError);
  });
});
