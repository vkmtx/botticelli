import { describe, expect, it } from 'vitest';
import { type Ref, refId } from '../../src/core/types.js';
import { dedupe, dhash, hamming } from '../../src/pipeline/dedupe.js';
import { decode, encodeJpeg, type RawImage, resize } from '../../src/pipeline/image.js';
import { badge, BLUE, checker, crop, GREEN, halves, hGradient, RED, solid, stacked, vGradient, WHITE, BLACK, wordmark, YELLOW } from './helpers.js';

const ref = (key: string, hash?: string): Ref => ({
  source: 'pinterest',
  key,
  imageUrl: `https://i.example/${key}.jpg`,
  ...(hash ? { dhash: hash } : {}),
});

describe('dhash', () => {
  it('is 16 lowercase hex characters', () => {
    expect(dhash(hGradient(90, 60, BLACK, WHITE))).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is deterministic and a flat image has no gradient bits', () => {
    expect(dhash(solid(50, 50, RED))).toBe('0000000000000000');
    const g = hGradient(90, 60, RED, BLUE);
    expect(dhash(g)).toBe(dhash(g));
  });

  it('an image and a resized, re-encoded copy are at most 6 apart', () => {
    const patterns = [
      hGradient(360, 240, [10, 20, 30], [250, 200, 120]),
      checker(360, 240, 40, RED, GREEN),
      halves(360, 240, RED, BLUE),
      vGradient(360, 240, BLACK, WHITE),
    ];
    for (const img of patterns) {
      const copy = decode(encodeJpeg(resize(img, 180, 120), 60), 'image/jpeg');
      expect(hamming(dhash(img), dhash(copy))).toBeLessThanOrEqual(6);
    }
  });

  it('different patterns are more than 20 apart', () => {
    const rising = hGradient(360, 240, BLACK, WHITE);
    const falling = hGradient(360, 240, WHITE, BLACK);
    const checkered = checker(360, 240, 40, BLACK, WHITE); // one cell per hash sample
    expect(hamming(dhash(rising), dhash(falling))).toBe(64);
    expect(hamming(dhash(rising), dhash(checkered))).toBeGreaterThan(20);
    expect(hamming(dhash(falling), dhash(checkered))).toBeGreaterThan(20);
  });

  it('works on tiny images', () => {
    expect(dhash(solid(1, 1, RED))).toMatch(/^[0-9a-f]{16}$/);
    expect(dhash(stacked(3, 2, RED, BLUE))).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('hamming', () => {
  it('counts differing bits across the 64-bit hash', () => {
    expect(hamming('0000000000000000', '0000000000000000')).toBe(0);
    expect(hamming('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hamming('0000000000000001', '0000000000000003')).toBe(1);
    expect(hamming('f000000000000000', '0f00000000000000')).toBe(8);
  });
});

describe('dedupe', () => {
  it('keeps the first occurrence and names the kept ref each repost matches', () => {
    const a = ref('a', '0000000000000000');
    const b = ref('b', '0000000000000007'); // 3 bits from a
    const c = ref('c', 'ffffffffffffffff');
    const d = ref('d', 'fffffffffffffff0'); // 4 bits from c
    const out = dedupe([a, c, b, d]);
    expect(out.kept).toEqual([a, c]);
    expect(out.reposts).toEqual([
      { ref: b, of: a },
      { ref: d, of: c },
    ]);
  });

  it('threshold is inclusive and configurable', () => {
    const a = ref('a', '0000000000000000');
    const six = ref('six', '000000000000003f');
    const seven = ref('seven', '000000000000007f');
    expect(dedupe([a, six, seven]).kept).toEqual([a, seven]);
    expect(dedupe([a, seven], { threshold: 7 }).kept).toEqual([a]);
    expect(dedupe([a, six], { threshold: 0 }).kept).toEqual([a, six]);
  });

  it('always keeps refs without a dhash, and does not compare against them', () => {
    const a = ref('a', '0000000000000000');
    const noHash1 = ref('n1');
    const noHash2 = ref('n2');
    const b = ref('b', '0000000000000000');
    const out = dedupe([noHash1, a, noHash2, b]);
    expect(out.kept).toEqual([noHash1, a, noHash2]);
    expect(out.reposts).toEqual([{ ref: b, of: a }]);
  });
});

describe('dedupe with pixels', () => {
  /** Refs hashed from their images, and the pixel map the server passes. */
  const load = (images: Record<string, RawImage>) => {
    const refs = Object.entries(images).map(([key, img]) => ref(key, dhash(img)));
    return { refs, pixels: new Map(refs.map((r) => [refId(r), images[r.key]!])) };
  };
  const keys = (refs: Ref[]) => refs.map((r) => r.key);

  it('keeps different wordmarks centred on a flat background, though their hashes are close', () => {
    const { refs, pixels } = load({
      a: wordmark(236, 236, '1101011', BLACK, WHITE),
      b: wordmark(236, 236, '1011101', BLACK, WHITE),
    });
    expect(hamming(refs[0]!.dhash!, refs[1]!.dhash!)).toBeLessThanOrEqual(6);
    expect(keys(dedupe(refs, { pixels }).kept)).toEqual(['a', 'b']);
  });

  it('still drops a resized, re-encoded copy of a wordmark', () => {
    const a = wordmark(236, 236, '1101011', BLACK, WHITE);
    const { refs, pixels } = load({ a, copy: decode(encodeJpeg(resize(a, 150, 150), 60), 'image/jpeg') });
    const out = dedupe(refs, { pixels });
    expect(out.reposts).toEqual([{ ref: refs[1], of: refs[0] }]);
  });

  it('drops a cropped re-upload', () => {
    const a = wordmark(236, 236, '1101011', BLACK, WHITE);
    for (const copy of [crop(a, 0, 0, 0, 12), crop(a, 7, 7, 7, 7), crop(a, 8, 3, 1, 5)]) {
      const { refs, pixels } = load({ a, copy });
      expect(hamming(refs[0]!.dhash!, refs[1]!.dhash!)).toBeLessThanOrEqual(6);
      expect(dedupe(refs, { pixels }).reposts).toEqual([{ ref: refs[1], of: refs[0] }]);
      expect(dedupe([...refs].reverse(), { pixels }).reposts).toEqual([{ ref: refs[0], of: refs[1] }]);
    }
  });

  it('keeps different logos that share a container, down to small and similar glyphs', () => {
    const glyphs = {
      H: '1000110001111111000110001',
      N: '1000111001101011001110001',
      O: '0111010001100011000101110',
      D: '1111010001100011000111110',
    };
    for (const radius of [20, 40, 60]) {
      const { refs, pixels } = load(Object.fromEntries(Object.entries(glyphs).map(([k, g]) => [k, badge(radius, g)])));
      expect(hamming(refs[0]!.dhash!, refs[1]!.dhash!)).toBeLessThanOrEqual(6);
      expect(keys(dedupe(refs, { pixels }).kept)).toEqual(['H', 'N', 'O', 'D']);
    }
  });

  it.each([
    ['black', BLACK, WHITE],
    ['white', WHITE, BLACK],
  ])('keeps different %s logos on a transparent background', (_name, ink, paper) => {
    const clear = (img: RawImage): RawImage => {
      const data = img.data.slice();
      for (let i = 0; i < data.length; i += 4) if (data[i] === paper[0]) data[i + 3] = 0;
      return { ...img, data };
    };
    const { refs, pixels } = load({
      a: clear(wordmark(236, 236, '1101011', ink, paper)),
      b: clear(wordmark(236, 236, '1011101', ink, paper)),
    });
    expect(keys(dedupe(refs, { pixels }).kept)).toEqual(['a', 'b']);
  });

  it('keeps the same wordmark in another background colour', () => {
    const { refs, pixels } = load({
      a: wordmark(236, 236, '1101011', BLACK, WHITE),
      b: wordmark(236, 236, '1101011', BLACK, YELLOW),
    });
    expect(keys(dedupe(refs, { pixels }).kept)).toEqual(['a', 'b']);
  });

  it('flat images are reposts only when the colour matches', () => {
    const { refs, pixels } = load({ red: solid(60, 60, RED), red2: solid(90, 90, RED), blue: solid(60, 60, BLUE) });
    const out = dedupe(refs, { pixels });
    expect(keys(out.kept)).toEqual(['red', 'blue']);
    expect(out.reposts).toEqual([{ ref: refs[1], of: refs[0] }]);
  });

  it('falls back to the hash alone when either image has no pixels', () => {
    const { refs, pixels } = load({
      a: wordmark(236, 236, '1101011', BLACK, WHITE),
      b: wordmark(236, 236, '1011101', BLACK, WHITE),
    });
    pixels.delete(refId(refs[1]!));
    expect(keys(dedupe(refs, { pixels }).kept)).toEqual(['a']);
  });
});
