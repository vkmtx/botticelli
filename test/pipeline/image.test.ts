import { describe, expect, it } from 'vitest';
import { decode, encodeJpeg, resize } from '../../src/pipeline/image.js';
import { BLACK, BLUE, deltaE, halves, hGradient, make, pixel, pngBytes, RED, solid, WHITE } from './helpers.js';

describe('image', () => {
  it('a JPEG round trip keeps the dimensions and the colours', () => {
    const bytes = encodeJpeg(solid(97, 61, RED));
    expect(bytes).toBeInstanceOf(Uint8Array);
    const back = decode(bytes, 'image/jpeg');
    expect([back.width, back.height]).toEqual([97, 61]);
    expect(back.data).toHaveLength(97 * 61 * 4);
    const [r, g, b] = pixel(back, 40, 30);
    expect(deltaE([r, g, b], RED)).toBeLessThan(5);
  });

  it('decodes PNG exactly, alpha included', () => {
    const img = halves(8, 4, RED, BLUE);
    const back = decode(pngBytes(img), 'image/png');
    expect(back.width).toBe(8);
    expect(back.height).toBe(4);
    expect(pixel(back, 0, 0)).toEqual([...RED, 255]);
    expect(pixel(back, 7, 3)).toEqual([...BLUE, 255]);
  });

  it('accepts a mime type with parameters or different case', () => {
    expect(decode(encodeJpeg(solid(4, 4, RED)), 'IMAGE/JPEG; charset=binary').width).toBe(4);
  });

  it('throws on formats it cannot decode', () => {
    expect(() => decode(new Uint8Array([1, 2, 3]), 'image/webp')).toThrow(/unsupported/i);
    expect(() => decode(new Uint8Array([1, 2, 3]), 'image/gif')).toThrow(/unsupported/i);
  });

  it('refuses images over 4096 in either dimension before decoding the pixels', () => {
    expect(() => decode(pngBytes(solid(4097, 1, RED)), 'image/png')).toThrow(/4096/);
    expect(() => decode(pngBytes(solid(1, 4097, RED)), 'image/png')).toThrow(/4096/);
    expect(() => decode(encodeJpeg(solid(4097, 2, RED)), 'image/jpeg')).toThrow(/4096/);
    expect(decode(pngBytes(solid(4096, 1, RED)), 'image/png').width).toBe(4096);
  });

  it('refuses interlaced PNGs before inflating them (pngjs has no output cap)', () => {
    const bytes = pngBytes(solid(1, 1, RED));
    expect(bytes[28]).toBe(0);
    bytes[28] = 1; // IHDR interlace method: Adam7
    expect(() => decode(bytes, 'image/png')).toThrow(/interlaced/i);
  });

  it('refuses a PNG whose first chunk is not IHDR', () => {
    const bytes = pngBytes(solid(1, 1, RED));
    bytes.set([0x66, 0x6f, 0x6f, 0x21], 12); // "foo!"
    expect(() => decode(bytes, 'image/png')).toThrow(/IHDR/);
  });

  it('refuses a file too short to be a PNG', () => {
    expect(() => decode(new Uint8Array(10), 'image/png')).toThrow(/PNG/);
  });

  it('does not leave dark fringes when averaging across transparent pixels', () => {
    // left half opaque white, right half fully transparent black
    const img = make(8, 2, (x) => (x < 4 ? WHITE : BLACK));
    for (let y = 0; y < 2; y++) for (let x = 4; x < 8; x++) img.data[(y * 8 + x) * 4 + 3] = 0;
    for (const out of [resize(img, 2, 1), resize(img, 16, 2)]) {
      for (let x = 0; x < out.width; x++) {
        const [r, g, b, a] = pixel(out, x, 0);
        if (a > 0) expect([r, g, b], `x=${x} a=${a}`).toEqual([255, 255, 255]);
      }
    }
    const half = resize(img, 3, 1); // the middle pixel straddles the edge
    const mid = pixel(half, 1, 0);
    expect(mid[3]).toBeGreaterThan(0);
    expect(mid[3]).toBeLessThan(255);
    expect(mid.slice(0, 3)).toEqual([255, 255, 255]);
  });

  it('resize produces the requested size', () => {
    const out = resize(solid(40, 20, RED), 10, 5);
    expect([out.width, out.height, out.data.length]).toEqual([10, 5, 200]);
    expect(pixel(out, 5, 2)).toEqual([...RED, 255]);
  });

  it('resize is bilinear when upscaling: a ramp gets intermediate values', () => {
    const out = resize(hGradient(2, 1, [0, 0, 0], [200, 200, 200]), 8, 1);
    const reds = Array.from({ length: 8 }, (_, x) => pixel(out, x, 0)[0]);
    expect(reds[0]).toBe(0);
    expect(reds[7]).toBe(200);
    for (let i = 1; i < 8; i++) expect(reds[i]!).toBeGreaterThanOrEqual(reds[i - 1]!);
    expect(new Set(reds).size).toBeGreaterThan(4);
  });

  it('resize keeps the average colour when shrinking a fine pattern', () => {
    const fine = hGradient(64, 1, [0, 0, 0], [255, 255, 255]);
    const out = resize(fine, 4, 1);
    const reds = Array.from({ length: 4 }, (_, x) => pixel(out, x, 0)[0]!);
    expect(reds[0]!).toBeLessThan(60);
    expect(reds[3]!).toBeGreaterThan(195);
  });
});
