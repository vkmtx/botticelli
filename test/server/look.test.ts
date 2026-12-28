// The Sheet `look` draws: it fits a box a model can read, a bigger size never shows smaller tiles, and a
// few refs take their images' own shape.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import { decode, type RawImage } from '../../src/pipeline/image.js';
import { RED, solid } from '../pipeline/helpers.js';
import { CDN, cleanup, connect, fakeSource, makeCtx } from './helpers.js';

afterEach(cleanup);

type Content = Array<{ type: string; text?: string; data?: string }>;
type Size = 'thumb' | 'medium' | 'large';
const SIZES: Size[] = ['thumb', 'medium', 'large'];

/** A client whose CDN serves a red image of each `[width, height]`, at `<CDN>0.jpg`, `1.jpg`… */
async function clientFor(shapes: [number, number][]) {
  const images = Object.fromEntries(shapes.map(([w, h], i) => [`${CDN}${i}.jpg`, solid(w, h, RED)]));
  const client = await connect(await makeCtx({ sources: [fakeSource([], { images })] }));
  return { client, urls: Object.keys(images) };
}

async function look(client: Client, refs: string[], size: Size): Promise<RawImage> {
  const res = await client.callTool({ name: 'look', arguments: { refs, size } });
  const content = res.content as Content;
  expect(res.isError, content[0]!.text).toBeFalsy();
  return decode(Buffer.from(content[1]!.data!, 'base64'), 'image/jpeg');
}

/** The pixels of each tile that show its image (the label covers a corner of it). */
function painted(sheet: RawImage, tiles: number): number {
  let red = 0;
  for (let i = 0; i < sheet.data.length; i += 4) {
    if (sheet.data[i]! > 170 && sheet.data[i + 1]! < 90 && sheet.data[i + 2]! < 90) red++;
  }
  return red / tiles;
}

describe('look keeps the Sheet inside 1568 × 1568, and a bigger size never shows smaller tiles', () => {
  const SHAPES: [string, [number, number]][] = [
    ['landscape', [736, 414]],
    ['portrait', [414, 736]],
  ];
  it.each(SHAPES.flatMap(([name, shape]) => [1, 2, 4, 6, 12, 24, 36].map((n) => [n, name, shape] as const)))(
    '%i %s refs',
    async (n, _name, shape) => {
      const { client, urls } = await clientFor([shape]);
      const refs = Array.from({ length: n }, () => urls[0]!);
      const areas: number[] = [];
      for (const size of SIZES) {
        const sheet = await look(client, refs, size);
        expect(sheet.width, `${size} width`).toBeLessThanOrEqual(1568);
        expect(sheet.height, `${size} height`).toBeLessThanOrEqual(1568);
        areas.push(painted(sheet, n));
      }
      // 1% of slack for the JPEG edges.
      expect(areas[1]!, 'medium under thumb').toBeGreaterThanOrEqual(areas[0]! * 0.99);
      expect(areas[2]!, 'large under medium').toBeGreaterThanOrEqual(areas[1]! * 0.99);
    }
  );

  it.each([
    [24, 6 * 236 + 7 * 8, 4 * 314 + 5 * 8],
    [36, 6 * 189 + 7 * 8, 6 * 252 + 7 * 8],
  ])('a thumb Sheet of %i keeps cells wide enough to read', async (n, width, height) => {
    const { client, urls } = await clientFor([[236, 314]]);
    const sheet = await look(client, Array.from({ length: n }, () => urls[0]!), 'thumb');
    expect([sheet.width, sheet.height]).toEqual([width, height]);
  });
});

describe('look shapes the cells of 1 to 4 refs to their images', () => {
  it.each([
    ['landscape', [736, 414], [752, 430]],
    ['portrait', [736, 1104], [752, 1120]],
  ] as const)('one %s ref at large is shown at its downloaded size', async (_name, [w, h], dims) => {
    const { client, urls } = await clientFor([[w, h]]);
    const sheet = await look(client, urls, 'large');
    expect([sheet.width, sheet.height]).toEqual(dims);
  });

  it.each([
    ['landscape', [3840, 2160], [1568, 889]],
    ['portrait', [2160, 3840], [889, 1568]],
  ] as const)('one %s ref larger than the box fills it', async (_name, [w, h], dims) => {
    const { client, urls } = await clientFor([[w, h]]);
    const sheet = await look(client, urls, 'large');
    expect([sheet.width, sheet.height]).toEqual(dims);
  });

  it('a small image is never enlarged', async () => {
    const { client, urls } = await clientFor([[200, 150]]);
    const sheet = await look(client, urls, 'large');
    expect([sheet.width, sheet.height]).toEqual([216, 166]);
  });

  it('a tiny image still gets a cell that holds its whole label', async () => {
    const { client, urls } = await clientFor([[10, 10]]);
    const sheet = await look(client, urls, 'large');
    // `p:xxxx` is 6 glyphs of 18 px, less the last space, plus 3 px of padding a side.
    expect(sheet.width).toBeGreaterThanOrEqual(111 + 16);
    expect(sheet.height).toBeGreaterThanOrEqual(27 + 16);
    expect(painted(sheet, 1)).toBeLessThanOrEqual(100);
  });

  it.each([
    ['two landscape refs stack', [[1504, 846], [1504, 846]], [1372 + 16, 2 * 772 + 24]],
    ['two portrait refs sit side by side', [[736, 1104], [736, 1104]], [2 * 736 + 24, 1104 + 16]],
  ] as const)('%s, for the largest tiles', async (_name, shapes, dims) => {
    const { client, urls } = await clientFor(shapes.map(([w, h]) => [w, h]));
    const sheet = await look(client, urls, 'large');
    expect([sheet.width, sheet.height]).toEqual(dims);
  });

  it.each([
    ['thumb', [314 + 16, 177 + 16]],
    ['medium', [480 + 16, 270 + 16]],
  ] as const)('at %s the long side of a cell is bounded', async (size, dims) => {
    const { client, urls } = await clientFor([[1504, 846]]);
    const sheet = await look(client, urls, size);
    expect([sheet.width, sheet.height]).toEqual(dims);
  });

  it('refs of different shapes share one cell, each at most its own size', async () => {
    const { client, urls } = await clientFor([[736, 1104], [1504, 846]]);
    const [medium, large] = [await look(client, urls, 'medium'), await look(client, urls, 'large')];
    expect(large.width).toBeLessThanOrEqual(1568);
    expect(large.height).toBeLessThanOrEqual(1568);
    expect(painted(large, 2)).toBeGreaterThan(painted(medium, 2));
  });
});
