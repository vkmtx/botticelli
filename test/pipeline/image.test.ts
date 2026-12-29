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

  describe('JPEG scans', () => {
    // A 24x16 gradient made for this test, saved progressive by libjpeg: 10 scans.
    const progressive = new Uint8Array(
      Buffer.from(
        '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wgARCAAQABgDASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAIE/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAME/9oADAMBAAIQAxAAAAHAlfRSR//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAQUCX//EABURAQEAAAAAAAAAAAAAAAAAAAAU/9oACAEDAQE/AalT/8QAFREBAQAAAAAAAAAAAAAAAAAAABT/2gAIAQIBAT8BmTP/xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAY/Al//xAAWEAEBAQAAAAAAAAAAAAAAAAARACD/2gAIAQEAAT8hZnH/2gAMAwEAAgADAAAAEPff/8QAFREBAQAAAAAAAAAAAAAAAAAAAHH/2gAIAQMBAT8QpT//xAAVEQEBAAAAAAAAAAAAAAAAAAAAcf/aAAgBAgEBPxCUv//EABYQAQEBAAAAAAAAAAAAAAAAAAAREP/aAAgBAQABPxDRVV//2Q==',
        'base64'
      )
    );
    const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
    /** A grey progressive JPEG with this many scans of a few bytes, each of which walks every block. `extra` goes before the first scan. */
    const manyScans = (scans: number, side = 64, extra: number[] = []): Uint8Array => {
      const scan = [...segment(0xda, [1, 1, 0, 1, 63, 0]), ...new Array(Math.ceil((Math.ceil((side / 8) ** 2 / 16384) * 15) / 8)).fill(0)];
      return Uint8Array.from([
        ...[0xff, 0xd8],
        ...segment(0xdb, [0, ...new Array(64).fill(1)]),
        ...segment(0xc2, [8, side >> 8, side & 255, side >> 8, side & 255, 1, 1, 0x11, 0]),
        ...segment(0xc4, [0x10, 1, ...new Array(15).fill(0), 0xe0]), // one code, '0', and 14 bits: skip 16384 blocks or more
        ...extra,
        ...new Array(scans).fill(scan).flat(),
        ...[0xff, 0xd9],
      ]);
    };
    const spliced = (bytes: Uint8Array, at: number, more: number[]) => Uint8Array.from([...bytes.slice(0, at), ...more, ...bytes.slice(at)]);

    it('decodes an ordinary progressive JPEG, and one with 64 scans', () => {
      const image = decode(progressive, 'image/jpeg');
      expect([image.width, image.height]).toEqual([24, 16]);
      expect(decode(manyScans(64), 'image/jpeg').width).toBe(64);
    });

    it('refuses more than 64 scans, before the decoder spends time on each', () => {
      expect(() => decode(manyScans(65), 'image/jpeg')).toThrow(/64 times/);
      const started = performance.now();
      expect(() => decode(manyScans(3000, 2048), 'image/jpeg')).toThrow(/64 times/);
      expect(performance.now() - started).toBeLessThan(500);
    });

    it('refuses scans that name the same component again and again', () => {
      const naming = (perScan: number, scans: number, side = 64): Uint8Array => {
        const bytes = manyScans(scans, side);
        const header = Buffer.from(segment(0xda, [1, 1, 0, 1, 63, 0]));
        const wide = segment(0xda, [perScan, ...new Array(perScan).fill([1, 0]).flat(), 1, 63, 0]);
        const parts: number[] = [];
        for (let at = 0; at < bytes.length; ) {
          const scan = header.equals(bytes.subarray(at, at + header.length));
          parts.push(...(scan ? wide : [bytes[at]!]));
          at += scan ? header.length : 1;
        }
        return Uint8Array.from(parts);
      };
      const started = performance.now();
      expect(() => decode(naming(255, 1, 2048), 'image/jpeg')).toThrow(/64 times/);
      expect(() => decode(naming(4, 17), 'image/jpeg')).toThrow(/64 times/);
      expect(performance.now() - started).toBeLessThan(500);
    });

    /** A grey JPEG with one scan and no data after it: 16-bit codes, each with 15 more bits, for every coefficient. */
    const starved = (side: number, lastCoefficient: number, end: number[] = []): Uint8Array =>
      Uint8Array.from([
        ...[0xff, 0xd8],
        ...segment(0xdb, [0, ...new Array(64).fill(1)]),
        ...segment(0xc2, [8, side >> 8, side & 255, side >> 8, side & 255, 1, 1, 0x11, 0]),
        ...segment(0xc4, [0x10, ...new Array(15).fill(0), 1, 0x0f]),
        ...segment(0xda, [1, 1, 0, 1, lastCoefficient, 0]),
        ...end,
      ]);

    it('stops at the end of the data, instead of reading on for every block', () => {
      const started = performance.now();
      expect(() => decode(starved(2048, 63), 'image/jpeg')).toThrow();
      expect(() => decode(starved(2048, 63, [0, 0, 0, 0]), 'image/jpeg')).toThrow();
      // cut inside the scan header, at every byte of it
      for (let cut = 1; cut <= 8; cut++) expect(() => decode(starved(2048, 63).slice(0, -cut), 'image/jpeg')).toThrow();
      expect(performance.now() - started).toBeLessThan(500);
    });

    it('refuses frame headers that add up to more rows than any image has, before the decoder builds them', () => {
      const frame = (height: number, width: number, ids: number[], sampling = 0x1f) =>
        segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, ids.length, ...ids.flatMap((id) => [id, sampling, 0])]);
      const every = Array.from({ length: 255 }, (_, i) => i);
      const small = frame(8, 8, [1], 0x11);
      const file = (...parts: number[][]) => Uint8Array.from([0xff, 0xd8, ...small, ...parts.flat(), 0xff, 0xd9]);
      const started = performance.now();
      expect(() => decode(file(...new Array(6).fill(frame(65535, 0, every))), 'image/jpeg')).toThrow(/frame headers/);
      expect(() => decode(file(...new Array(300).fill(frame(4096, 0, every))), 'image/jpeg')).toThrow(/frame headers/);
      expect(() => decode(file(frame(65535, 8, new Array(255).fill(1))), 'image/jpeg')).toThrow(/frame headers/);
      expect(performance.now() - started).toBeLessThan(500);
    });

    it('stays quick on headers that overlap all over a large file', () => {
      const started = performance.now();
      for (const marker of [0xc0, 0xda]) {
        const bytes = new Uint8Array(8_000_000).fill(0x11);
        bytes.set([0xff, 0xd8, ...segment(0xc0, [8, 0, 8, 0, 8, 1, 0x11, 0x11, 0])]);
        for (let i = 40; i < bytes.length - 12; i += 12) bytes.set([0xff, marker, 0, 0, 8, 0, 1, 0, 1, 255], i);
        expect(() => decode(bytes, 'image/jpeg')).toThrow();
      }
      expect(performance.now() - started).toBeLessThan(1500);
    });

    it('refuses a scan that goes past the 64 coefficients of a block', () => {
      expect(() => decode(starved(64, 64, [0, 0xff, 0xd9]), 'image/jpeg')).toThrow(/coefficients/);
    });

    it('reads a JPEG with other data after its end, as a phone puts a video there', () => {
      const rand = (() => {
        let s = 7;
        return () => {
          s = (Math.imul(s, 1103515245) + 12345) >>> 0;
          return s >>> 24;
        };
      })();
      const video = Array.from({ length: 1_000_000 }, rand);
      for (let i = 0; i < 100; i++) video.splice(i * 1000, 3, 0xff, 0xda, 0);
      for (let i = 0; i < 20; i++) video.splice(i * 1000 + 500, 8, 0xff, 0xda, 0, 9, 0, 0, 200, 0); // names no component
      const both = new Uint8Array(progressive.length + video.length);
      both.set(progressive);
      both.set(video, progressive.length);
      expect(decode(both, 'image/jpeg').width).toBe(24);
    });

    it('counts scans that a wrong segment length hides', () => {
      // The decoder reads a restart interval as 4 bytes, whatever its length says.
      const hiding = manyScans(65, 64, [0xff, 0xdd, 0xff, 0xf0, 0, 0]);
      expect(() => decode(hiding, 'image/jpeg')).toThrow(/64 times/);
      expect(() => decode(spliced(manyScans(65), 2, [0xff, 0xe0, 0, 0]), 'image/jpeg')).toThrow(/64 times/);
    });

    it('does not count what a thumbnail or a colour profile holds', () => {
      const metadata = segment(0xe1, new Array(200).fill([0xff, 0xda]).flat());
      expect(decode(spliced(progressive, 2, [...metadata, ...metadata]), 'image/jpeg').width).toBe(24);
    });

    it.each([[[]], [[0xff]], [[0xff, 0xd8]], [[0xff, 0xd8, 0xff]], [[0xff, 0xd8, 0xff, 0xe0]], [[0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 1]]])(
      'ends at once on a file cut short: %j',
      (bytes) => {
        expect(() => decode(Uint8Array.from(bytes), 'image/jpeg')).toThrow();
      }
    );

    it('reads a large file of markers and nothing else in linear time', () => {
      const started = performance.now();
      for (const fill of [[0xff], [0xff, 0xe0, 0, 2], [0xff, 0xe0, 0, 0]]) {
        const bytes = new Uint8Array(4_000_000).map((_, i) => fill[i % fill.length]!);
        bytes.set([0xff, 0xd8]);
        expect(() => decode(bytes, 'image/jpeg')).toThrow();
      }
      expect(performance.now() - started).toBeLessThan(5000);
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
