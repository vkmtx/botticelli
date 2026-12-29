import { describe, expect, it } from 'vitest';
import { encodeJpeg, decode, resize } from '../../src/pipeline/image.js';
import type { RawImage } from '../../src/pipeline/image.js';
import { mergePalettes, palette } from '../../src/pipeline/palette.js';
import { BLACK, BLUE, deltaE, GREEN, halves, hex, make, pixel, RED, solid, WHITE, YELLOW } from './helpers.js';
import type { Rgb } from './helpers.js';

/** Seeded numbers in [0, 1), so every fixture below is the same on every run. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` colours, ΔE ≥ 30 apart. */
function distinctColours(count: number, rand: () => number): Rgb[] {
  const colours: Rgb[] = [];
  while (colours.length < count) {
    const c: Rgb = [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)];
    if (colours.every((o) => deltaE(o, c) >= 30)) colours.push(c);
  }
  return colours;
}

/** A poster of `count` flat colours, ΔE ≥ 30 apart, in rectangles of unequal area. */
function poster(count: number, seed: number): { img: RawImage; colours: Rgb[] } {
  const rand = random(seed);
  const colours = distinctColours(count, rand);
  const rects = [{ x: 0, y: 0, w: 472, h: 472 }];
  while (rects.length < count) {
    rects.sort((a, b) => b.w * b.h - a.w * a.h);
    const r = rects.shift()!;
    const cut = 0.4 + rand() * 0.2;
    if (r.w >= r.h) {
      const w = Math.round(r.w * cut);
      rects.push({ ...r, w }, { ...r, x: r.x + w, w: r.w - w });
    } else {
      const h = Math.round(r.h * cut);
      rects.push({ ...r, h }, { ...r, y: r.y + h, h: r.h - h });
    }
  }
  const art = make(472, 472, (x, y) =>
    colours[rects.findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)]!
  );
  // Shrunk and compressed as a CDN thumbnail is: the edges between rectangles become blends.
  return { img: jpeg(resize(art, 236, 236)), colours };
}

/** Colour at half the resolution of brightness, as CDN JPEGs store it (this encoder does not). */
function halfChroma(img: RawImage): RawImage {
  const luma = ([r, g, b]: number[]) => 0.299 * r! + 0.587 * g! + 0.114 * b!;
  return make(img.width, img.height, (x, y) => {
    const block = [0, 1, 2, 3].map((i) =>
      pixel(img, Math.min(img.width - 1, x - (x % 2) + (i % 2)), Math.min(img.height - 1, y - (y % 2) + (i >> 1)))
    );
    const own = luma(pixel(img, x, y));
    return [0, 1, 2].map((c) => {
      const chroma = block.reduce((sum, p) => sum + p[c]! - luma(p), 0) / 4;
      return Math.max(0, Math.min(255, Math.round(own + chroma)));
    }) as unknown as Rgb;
  });
}

/** Upright stripes, shrunk and with halved chroma. Every row is the same, so two are made and then repeated. */
function stripes(colours: Rgb[]): RawImage {
  const ends = [203, 331, 407, 472];
  const rows = halfChroma(resize(make(472, 4, (x) => colours[ends.findIndex((end) => x < end)]!), 236, 2));
  return make(236, 354, (x, y) => pixel(rows, x, y % 2).slice(0, 3) as unknown as Rgb);
}

const jpeg = (img: RawImage, quality = 88): RawImage => decode(encodeJpeg(img, quality), 'image/jpeg');

/** The share of the pixels within ΔE 10 of `colour`, measured on every other row and column. */
function share(img: RawImage, colour: string): number {
  const known = new Map<number, boolean>();
  let near = 0;
  let seen = 0;
  for (let y = 0; y < img.height; y += 2) {
    for (let x = 0; x < img.width; x += 2) {
      const [r, g, b] = pixel(img, x, y);
      const key = (r << 16) | (g << 8) | b;
      let hit = known.get(key);
      if (hit === undefined) {
        hit = deltaE(colour, [r, g, b]) <= 10;
        known.set(key, hit);
      }
      if (hit) near++;
      seen++;
    }
  }
  return near / seen;
}

const SKY_RED: Rgb = [200, 40, 40];
const SKY_YELLOW: Rgb = [240, 200, 40];

/** A smooth blue sky with a small red block and a small yellow one. */
const sky = (side: number): RawImage =>
  jpeg(
    make(236, 236, (x, y) => {
      if (x >= 30 && x < 30 + side && y >= 160 && y < 160 + side) return SKY_RED;
      if (x >= 160 && x < 160 + side && y >= 160 && y < 160 + side) return SKY_YELLOW;
      const t = y / 235;
      return [Math.round(20 + 200 * t), Math.round(60 + 170 * t), Math.round(150 + 95 * t)];
    })
  );

/** Soft shapes, uneven light and grain, as in a photograph. */
function photo(seed: number): RawImage {
  const rand = random(seed);
  return jpeg(
    make(236, 354, (x, y) => {
      const ground: Rgb = y < 140 ? [150, 180, 205] : y < 260 ? [90, 110, 60] : [120, 90, 70];
      const base: Rgb = Math.hypot(x - 120, y - 190) < 60 ? [190, 60, 50] : ground;
      const light = 0.75 + 0.45 * (x / 235);
      const grain = (rand() - 0.5) * 36;
      return base.map((v) => Math.max(0, Math.min(255, Math.round(v * light + grain)))) as unknown as Rgb;
    })
  );
}

/** A flat scene with an item on 12% of it, whose brightness and colour both carry grain. */
function textured(item: Rgb, grain: number, seed: number): RawImage {
  const rand = random(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  return make(236, 354, (x, y) => {
    if (x < 50 || x >= 180 || y < 140 || y >= 217) return y < 120 ? [205, 190, 165] : y < 250 ? [150, 60, 45] : [95, 125, 190];
    const light = normal() * grain;
    return item.map((v) => Math.max(0, Math.min(255, Math.round(v + light + normal() * grain)))) as unknown as Rgb;
  });
}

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

describe('palette of an image with more colours than it returns', () => {
  for (const count of [4, 5, 6, 8, 10]) {
    it(`a flat poster of ${count} colours gives only colours of the poster`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const { img, colours } = poster(count, seed * 100 + count);
        const p = palette(img);
        const invented = p.filter((c) => colours.every((o) => deltaE(c, o) > 10));
        expect({ seed, invented }).toEqual({ seed, invented: [] });
        expect({ seed, size: p.length }).toEqual({ seed, size: Math.min(count, 5) });
      }
    });
  }

  it('takes no colour from the fringes that halved chroma leaves along edges', { timeout: 30_000 }, () => {
    for (let seed = 1; seed <= 60; seed++) {
      // Four upright stripes: long edges, so the blends along them add up.
      const colours = distinctColours(4, random(seed * 100 + 4));
      const img = jpeg(stripes(colours));
      const invented = palette(img).filter((c) => colours.every((o) => deltaE(c, o) > 10));
      expect({ seed, invented }).toEqual({ seed, invented: [] });
    }
  });

  it('gives both colours of a pattern that repeats in step with the sampled pixels', () => {
    const [navy, cream]: Rgb[] = [[20, 30, 90], [245, 235, 210]];
    const patterns: [string, RawImage][] = [
      ['32 pairs of stripes', make(236, 236, (x) => (Math.floor((x * 64) / 236) % 2 ? navy! : cream!))],
      ['18 pairs, 36 sampled columns', make(236, 420, (x) => (Math.floor((x * 36) / 236) % 2 ? navy! : cream!))],
      [
        'checks, 43 sampled columns',
        make(236, 354, (x, y) => ((Math.floor((x * 43) / 236) + Math.floor((y * 64) / 354)) % 2 ? navy! : cream!)),
      ],
    ];
    for (const [name, img] of patterns) {
      const p = palette(img);
      const missing = [navy!, cream!].filter((c) => p.every((o) => deltaE(o, c) > 10));
      expect({ name, missing, size: p.length }).toEqual({ name, missing: [], size: 2 });
    }
  });

  it('keeps a textured area, whose grain spreads it over many shades', () => {
    const teal: Rgb = [18, 67, 67];
    for (const grain of [14, 18]) {
      for (let seed = 1; seed <= 6; seed++) {
        const p = palette(jpeg(textured(teal, grain, seed), 80));
        // Clipping at black moves the mean of the area a little.
        expect({ grain, seed, teal: p.some((c) => deltaE(c, teal) < 15) }).toEqual({ grain, seed, teal: true });
      }
    }
  });

  it('keeps the tones of a small pattern apart, although they are as close as shades of grain', () => {
    const [maroon, brown]: Rgb[] = [[149, 70, 79], [97, 63, 46]];
    const bands: Rgb[] = [[110, 172, 39], [48, 87, 231], [247, 194, 216]];
    const inside = (v: number) => v >= 84 && v < 152;
    const img = make(256, 256, (x, y) =>
      inside(x) && inside(y) ? ((x >> 3) + (y >> 3)) % 2 ? brown! : maroon! : bands[Math.floor(y / 86)]!
    );
    for (const p of [palette(img), palette(jpeg(img, 88))]) {
      expect([maroon!, brown!, ...bands].filter((c) => p.every((o) => deltaE(o, c) > 8))).toEqual([]);
    }
  });

  it('puts the largest area first', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { img } = poster(8, seed);
      const p = palette(img);
      const shares = p.map((c) => share(img, c));
      // Within the error of sampling 64×64 pixels: two areas can be almost equal.
      expect({ seed, short: Math.max(0, Math.max(...shares) - shares[0]! - 0.02) }).toEqual({ seed, short: 0 });
    }
  });

  for (const side of [30, 40, 50]) {
    it(`keeps a red and a yellow accent of ${side} px on a gradient`, () => {
      const img = sky(side);
      const p = palette(img);
      expect(p).toHaveLength(5);
      expect(Math.min(...p.map((c) => deltaE(c, SKY_RED)))).toBeLessThan(10);
      expect(Math.min(...p.map((c) => deltaE(c, SKY_YELLOW)))).toBeLessThan(10);
      expect(p.filter((c) => share(img, c) < 0.01)).toEqual([]);
      expect(palette(img)).toEqual(p);
    });
  }

  it('keeps a thin coloured rule, which is no blend of the colours around it', () => {
    for (const top of [40, 41, 42, 43]) {
      const img = jpeg(make(236, 236, (_x, y) => (y >= top && y < top + 4 ? SKY_RED : y > 150 ? BLACK : WHITE)));
      const p = palette(img);
      expect({ top, red: p.some((c) => deltaE(c, SKY_RED) < 10) }).toEqual({ top, red: true });
      expect(p).toHaveLength(3);
    }
  });

  it('gives only colours that are in a noisy, photo-like image', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const img = photo(seed);
      const p = palette(img);
      expect(p).toHaveLength(5);
      expect({ seed, absent: p.filter((c) => share(img, c) < 0.01) }).toEqual({ seed, absent: [] });
      expect(Math.min(...p.map((c) => deltaE(c, [180, 57, 47])))).toBeLessThan(15); // the red shape
    }
  });

  it('one colour asked of four is one of the four, not their average', () => {
    const quads = [RED, BLUE, GREEN, YELLOW];
    const img = make(80, 80, (x, y) => quads[(x < 40 ? 0 : 1) + (y < 40 ? 0 : 2)]!);
    const [only] = palette(img, 1);
    expect(Math.min(...quads.map((c) => deltaE(only!, c)))).toBeLessThan(10);
  });

  it('a compressed single-colour image gives that colour alone', () => {
    const p = palette(jpeg(solid(236, 236, [123, 87, 201])));
    expect(p).toHaveLength(1);
    expect(deltaE(p[0]!, [123, 87, 201])).toBeLessThan(10);
  });

  it('still gives a colour for pure noise, where no colour covers much of the image', () => {
    const rand = random(7);
    const img = make(64, 64, () => [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)]);
    expect(palette(img).length).toBeGreaterThan(0);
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
