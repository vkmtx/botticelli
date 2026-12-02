import { describe, expect, it } from 'vitest';
import { decode, encodeJpeg, resize } from '../../src/pipeline/image.js';
import { BLACK, BLUE, deltaE, halves, hGradient, make, pixel, pngBytes, RED, solid, WHITE } from './helpers.js';

/** Splits a PNG into [type, whole chunk bytes] (length, type, data, crc). */
function pngChunks(bytes: Uint8Array): { type: string; raw: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: { type: string; raw: Uint8Array }[] = [];
  for (let o = 8; o < bytes.length; ) {
    const len = view.getUint32(o);
    out.push({ type: String.fromCharCode(...bytes.subarray(o + 4, o + 8)), raw: bytes.slice(o, o + 12 + len) });
    o += 12 + len;
  }
  return out;
}

function pngFrom(chunks: Uint8Array[], withSignature: Uint8Array): Uint8Array {
  const parts = [withSignature.slice(0, 8), ...chunks];
  const out = new Uint8Array(parts.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of parts) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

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

  describe('PNG chunk walk', () => {
    const base = pngBytes(solid(4, 4, RED));
    const chunks = pngChunks(base);
    const ihdr = chunks.find((c) => c.type === 'IHDR')!.raw;
    const rest = chunks.filter((c) => c.type !== 'IHDR').map((c) => c.raw);
    const interlacedIhdr = ihdr.slice();
    interlacedIhdr[8 + 12] = 1; // interlace byte of the IHDR data

    it('still decodes a normal PNG rebuilt from its chunks', () => {
      expect(decode(pngFrom([ihdr, ...rest], base), 'image/png').width).toBe(4);
    });

    it('refuses a second IHDR, even when the first one looks harmless', () => {
      expect(() => decode(pngFrom([ihdr, interlacedIhdr, ...rest], base), 'image/png')).toThrow(/IHDR/);
      expect(() => decode(pngFrom([ihdr, ...rest.slice(0, 1), ihdr, ...rest.slice(1)], base), 'image/png')).toThrow(/IHDR/);
    });

    it('refuses an IHDR that is not the first chunk', () => {
      expect(() => decode(pngFrom([...rest.slice(0, 1), ihdr, ...rest.slice(1)], base), 'image/png')).toThrow(/IHDR/);
    });

    it('refuses a chunk that runs past the end of the file', () => {
      expect(() => decode(base.slice(0, base.length - 20), 'image/png')).toThrow(/truncated|IEND/i);
      const cut = pngFrom([ihdr, ...rest], base);
      expect(() => decode(cut.slice(0, cut.length - 12), 'image/png')).toThrow(/IEND/);
    });

    it('refuses an unknown critical chunk but accepts ancillary ones', () => {
      const chunk = (type: string): Uint8Array => {
        const c = new Uint8Array(12);
        c.set([...type].map((ch) => ch.charCodeAt(0)), 4);
        return c;
      };
      expect(() => decode(pngFrom([ihdr, chunk('ABCD'), ...rest], base), 'image/png')).toThrow(/critical/i);
      expect(decode(pngFrom([ihdr, chunk('tEXt'), ...rest], base), 'image/png').width).toBe(4);
    });

    it('never lets pngjs see bytes after IEND', () => {
      const trailing = pngFrom([ihdr, ...rest, interlacedIhdr], base);
      const out = decode(trailing, 'image/png');
      expect([out.width, out.height]).toEqual([4, 4]);
    });

    it('refuses a signature that is not PNG', () => {
      const bad = base.slice();
      bad[1] = 0;
      expect(() => decode(bad, 'image/png')).toThrow(/PNG/);
    });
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
