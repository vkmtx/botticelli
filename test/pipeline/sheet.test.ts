import { describe, expect, it } from 'vitest';
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyph } from '../../src/pipeline/font.js';
import { decode } from '../../src/pipeline/image.js';
import { renderSheet } from '../../src/pipeline/sheet.js';
import { BLUE, deltaE, GREEN, halves, pixel, RED, solid, YELLOW, type Rgb } from './helpers.js';

const COLOURS: Rgb[] = [RED, BLUE, GREEN, YELLOW, [160, 60, 200]];
const lum = (p: number[]) => (p[0]! + p[1]! + p[2]!) / 3;

describe('font', () => {
  it('has a glyph for every label character', () => {
    for (const ch of '0123456789#p:abcdef') {
      const g = glyph(ch);
      expect(g, ch).toHaveLength(GLYPH_HEIGHT);
      for (const row of g) expect(row).toMatch(new RegExp(`^[01]{${GLYPH_WIDTH}}$`));
      expect(g.join('')).toContain('1');
    }
  });

  it('gives distinct shapes to distinct characters', () => {
    const chars = [...'0123456789#p:abcdef'];
    expect(new Set(chars.map((c) => glyph(c).join('/'))).size).toBe(chars.length);
  });
});

describe('renderSheet', () => {
  const tiles = COLOURS.map((c, i) => ({ image: solid(200, 280, c), label: `#${i + 1}` }));

  it('5 tiles → a 3-column, 2-row grid of 236×314 cells with 8px gaps', () => {
    const out = decode(renderSheet(tiles), 'image/jpeg');
    expect(out.width).toBe(3 * 236 + 4 * 8);
    expect(out.height).toBe(2 * 314 + 3 * 8);
  });

  it('draws the label box in each cell corner and the tile colour in the centre', () => {
    const out = decode(renderSheet(tiles), 'image/jpeg');
    tiles.forEach((_, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x0 = 8 + col * (236 + 8);
      const y0 = 8 + row * (314 + 8);
      let dark = 0;
      let white = 0;
      for (let y = y0; y < y0 + 30; y++) {
        for (let x = x0; x < x0 + 50; x++) {
          const l = lum(pixel(out, x, y));
          if (l < 40) dark++;
          if (l > 215) white++;
        }
      }
      expect(dark, `dark px in cell ${i}`).toBeGreaterThan(100);
      expect(white, `white px in cell ${i}`).toBeGreaterThan(20);
      const [r, g, b] = pixel(out, x0 + 118, y0 + 157);
      expect(deltaE([r, g, b], COLOURS[i]!), `centre of cell ${i}`).toBeLessThan(8);
    });
  });

  it('the gaps and unused cells stay the neutral #1a1a1a background', () => {
    const out = decode(renderSheet(tiles), 'image/jpeg');
    const [r, g, b] = pixel(out, 3, 3);
    expect(deltaE([r, g, b], [0x1a, 0x1a, 0x1a])).toBeLessThan(4);
    // 6th cell of the grid is empty
    const [r2, g2, b2] = pixel(out, 8 + 2 * 244 + 118, 8 + 314 + 8 + 157);
    expect(deltaE([r2, g2, b2], [0x1a, 0x1a, 0x1a])).toBeLessThan(4);
  });

  it('fits a tile inside its cell, centred, without cropping or stretching', () => {
    const wide = [{ image: halves(400, 100, RED, BLUE), label: '#1' }];
    const out = decode(renderSheet(wide, { columns: 1 }), 'image/jpeg');
    expect([out.width, out.height]).toEqual([236 + 16, 314 + 16]);
    // 400×100 scaled to 236×59: centred vertically, letterboxed with the background
    const mid = 8 + 157;
    expect(deltaE(pixel(out, 8 + 40, mid).slice(0, 3) as unknown as Rgb, RED)).toBeLessThan(8);
    expect(deltaE(pixel(out, 8 + 200, mid).slice(0, 3) as unknown as Rgb, BLUE)).toBeLessThan(8);
    const above = pixel(out, 8 + 118, 8 + 100);
    expect(deltaE(above.slice(0, 3) as unknown as Rgb, [0x1a, 0x1a, 0x1a])).toBeLessThan(4);
  });

  it('caps columns so the sheet is at most 1568px wide', () => {
    const many = Array.from({ length: 36 }, (_, i) => ({ image: solid(20, 20, COLOURS[i % 5]!), label: `#${i + 1}` }));
    const out = decode(renderSheet(many), 'image/jpeg');
    expect(out.width).toBeLessThanOrEqual(1568);
    expect(out.width).toBe(6 * 236 + 7 * 8);
    expect(out.height).toBe(6 * 314 + 7 * 8);
    const wide = decode(renderSheet(many, { columns: 20 }), 'image/jpeg');
    expect(wide.width).toBeLessThanOrEqual(1568);
  });

  it('honours cell size and gap options', () => {
    const out = decode(
      renderSheet([{ image: solid(10, 10, RED), label: '#1' }], { cellWidth: 100, cellHeight: 120, gap: 4 }),
      'image/jpeg'
    );
    expect([out.width, out.height]).toEqual([108, 128]);
  });

  it('throws on 0 tiles and on more than 36', () => {
    expect(() => renderSheet([])).toThrow(/at least one/i);
    const t = { image: solid(4, 4, RED), label: '#1' };
    expect(() => renderSheet(Array.from({ length: 37 }, () => t))).toThrow(/36/);
    expect(() => renderSheet(Array.from({ length: 36 }, () => t))).not.toThrow();
  });

  it('draws longer labels such as p:3f9a without throwing', () => {
    expect(() => renderSheet([{ image: solid(30, 40, RED), label: 'p:3f9a' }])).not.toThrow();
  });
});
