import { describe, expect, it } from 'vitest';
import { encodeJpeg, decode } from '../../src/pipeline/image.js';
import type { RawImage } from '../../src/pipeline/image.js';
import { mergePalettes, palette } from '../../src/pipeline/palette.js';
import { BLUE, deltaE, GREEN, halves, hex, make, RED, solid, YELLOW } from './helpers.js';

describe('palette', () => {
  it('returns both colours of a two-colour image, larger area first', () => {
    const img = make(100, 100, (x) => (x < 70 ? RED : BLUE)); // 70% red
    const p = palette(img);
    expect(p).toHaveLength(2);
    expect(deltaE(p[0]!, RED)).toBeLessThan(10);
    expect(deltaE(p[1]!, BLUE)).toBeLessThan(10);
    expect(p.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });

  it('a solid image gives one colour, however large k is', () => {
    expect(palette(solid(30, 30, GREEN), 5)).toEqual([hex(GREEN)]);
  });

  it('is deterministic', () => {
    const img = make(120, 80, (x, y) => [(x * 2) % 256, (y * 3) % 256, (x + y) % 256]);
    expect(palette(img, 5)).toEqual(palette(img, 5));
  });

  it('respects k', () => {
    const img = make(80, 80, (x, y) => [RED, BLUE, GREEN, YELLOW][(x < 40 ? 0 : 1) + (y < 40 ? 0 : 2)]!);
    expect(palette(img, 4)).toHaveLength(4);
    expect(palette(img, 2)).toHaveLength(2);
    expect(palette(img, 1)).toHaveLength(1);
  });

  it('merges near-duplicate centres (ΔE76 < 8)', () => {
    const img = make(100, 100, (x) => (x < 50 ? [200, 40, 40] : [203, 42, 41]));
    expect(palette(img, 5)).toHaveLength(1);
  });

  it('ignores transparent pixels', () => {
    const img: RawImage = halves(40, 40, RED, BLUE);
    for (let y = 0; y < 40; y++) {
      for (let x = 20; x < 40; x++) img.data[(y * 40 + x) * 4 + 3] = 0;
    }
    expect(palette(img)).toEqual([hex(RED)]);
  });

  it('an entirely transparent image has no palette', () => {
    const img = solid(8, 8, RED);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 0;
    expect(palette(img)).toEqual([]);
  });

  it('survives JPEG compression and large images', () => {
    const big = decode(encodeJpeg(make(400, 300, (x) => (x < 100 ? RED : BLUE)), 70), 'image/jpeg');
    const p = palette(big);
    expect(deltaE(p[0]!, BLUE)).toBeLessThan(10);
    expect(deltaE(p[1]!, RED)).toBeLessThan(10);
  });
});

describe('mergePalettes', () => {
  it('ranks colours shared by more palettes higher and merges near duplicates', () => {
    const merged = mergePalettes([
      ['#dc1e1e', '#1e3cdc'],
      ['#dd1f1f', '#28b446'],
      ['#dc1e1e', '#f0d228'],
    ]);
    expect(deltaE(merged[0]!, RED)).toBeLessThan(10);
    expect(merged).toHaveLength(4);
  });

  it('merges the nearest pair first, whatever the input order', () => {
    const greys = [['#282828'], ['#373737'], ['#3c3c3c']];
    const forward = mergePalettes(greys);
    const reversed = mergePalettes([...greys].reverse());
    expect(forward).toEqual(reversed);
    // #373737 and #3c3c3c are the closest pair and merge first; #282828 is too far from the blend
    expect(forward).toEqual(['#3a3a3a', '#282828']);
  });

  it('pools identical colours across palettes', () => {
    expect(mergePalettes([['#dc1e1e'], ['#dc1e1e', '#1e3cdc'], ['#dc1e1e']])).toEqual(['#dc1e1e', '#1e3cdc']);
  });

  it('does not lose a shared colour whose hexes differ slightly across many palettes', () => {
    // 140 images, each with its own unrelated dominant colour and a slightly different navy second
    const palettes = Array.from({ length: 140 }, (_, i) => [
      hex([(i * 47 + 100) % 256, (i * 89 + 30) % 256, (i * 131 + 200) % 256]),
      hex([10 + (i % 5), 20 + (i % 7), 90 + (i % 6)]),
    ]);
    const merged = mergePalettes(palettes, 3);
    expect(deltaE(merged[0]!, [12, 22, 92])).toBeLessThan(8);
    expect(mergePalettes(palettes, 3)).toEqual(merged);
    expect(mergePalettes([...palettes].reverse(), 3)).toEqual(mergePalettes([...palettes].reverse(), 3));
  });

  it('stays fast on hundreds of palettes', () => {
    const palettes = Array.from({ length: 500 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) => hex([(i * 37 + j * 51) % 256, (i * 91 + j * 17) % 256, (i * 13 + j * 71) % 256]))
    );
    const t = Date.now();
    expect(mergePalettes(palettes, 5).length).toBeLessThanOrEqual(5);
    expect(Date.now() - t).toBeLessThan(1500);
  });

  it('caps at k and handles empty input', () => {
    expect(mergePalettes([])).toEqual([]);
    expect(mergePalettes([[hex(RED), hex(BLUE), hex(GREEN)]], 2)).toHaveLength(2);
  });
});
