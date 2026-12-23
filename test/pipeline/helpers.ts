// Synthetic images for the pipeline tests. No third-party image ever enters the repo.
import { PNG } from 'pngjs';
import type { RawImage } from '../../src/pipeline/image.js';

export type Rgb = readonly [number, number, number];

export const RED: Rgb = [220, 30, 30];
export const BLUE: Rgb = [30, 60, 220];
export const GREEN: Rgb = [40, 180, 70];
export const YELLOW: Rgb = [240, 210, 40];
export const WHITE: Rgb = [255, 255, 255];
export const BLACK: Rgb = [0, 0, 0];

export function make(width: number, height: number, at: (x: number, y: number) => Rgb): RawImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = at(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

export const solid = (w: number, h: number, c: Rgb): RawImage => make(w, h, () => c);

/** Left half `a`, right half `b`. */
export const halves = (w: number, h: number, a: Rgb, b: Rgb): RawImage =>
  make(w, h, (x) => (x < w / 2 ? a : b));

/** Top half `a`, bottom half `b`. */
export const stacked = (w: number, h: number, a: Rgb, b: Rgb): RawImage =>
  make(w, h, (_x, y) => (y < h / 2 ? a : b));

/** Horizontal gradient from `a` (left) to `b` (right). */
export const hGradient = (w: number, h: number, a: Rgb, b: Rgb): RawImage =>
  make(w, h, (x) => {
    const t = w === 1 ? 0 : x / (w - 1);
    return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as unknown as Rgb;
  });

/** Vertical gradient from `a` (top) to `b` (bottom). */
export const vGradient = (w: number, h: number, a: Rgb, b: Rgb): RawImage =>
  make(w, h, (_x, y) => {
    const t = h === 1 ? 0 : y / (h - 1);
    return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as unknown as Rgb;
  });

export const checker = (w: number, h: number, cell: number, a: Rgb, b: Rgb): RawImage =>
  make(w, h, (x, y) => ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? a : b));

/** A small centred "wordmark" on a flat background: one vertical bar per `1` in `bars`. */
export const wordmark = (w: number, h: number, bars: string, ink: Rgb, paper: Rgb): RawImage =>
  make(w, h, (x, y) => {
    if (y < h * 0.44 || y >= h * 0.56) return paper;
    const bar = Math.floor(((x / w - 0.25) / 0.5) * bars.length);
    return bars[bar] === '1' ? ink : paper;
  });

/** A 236×236 white image with a centred black disc and a white 5×5 glyph (`1` = ink, row by row) in it. */
export const badge = (radius: number, glyph: string): RawImage => {
  const unit = radius / 5;
  const start = 118 - 2.5 * unit;
  return make(236, 236, (x, y) => {
    if (Math.hypot(x - 118, y - 118) >= radius) return WHITE;
    const col = Math.floor((x - start) / unit);
    const row = Math.floor((y - start) / unit);
    return col >= 0 && col < 5 && row >= 0 && row < 5 && glyph[row * 5 + col] === '1' ? WHITE : BLACK;
  });
};

/** `img` without that many pixels on each side. */
export const crop = (img: RawImage, left: number, top: number, right: number, bottom: number): RawImage =>
  make(img.width - left - right, img.height - top - bottom, (x, y) => {
    const [r, g, b] = pixel(img, x + left, y + top);
    return [r, g, b];
  });

export function pixel(img: RawImage, x: number, y: number): [number, number, number, number] {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!];
}

export function pngBytes(img: RawImage): Uint8Array {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  return new Uint8Array(PNG.sync.write(png));
}

export function hex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function lab(c: Rgb): [number, number, number] {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [lin(c[0]), lin(c[1]), lin(c[2])];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export function parseHex(h: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
}

/** CIE76 colour distance, computed independently of the code under test. */
export function deltaE(a: Rgb | string, b: Rgb | string): number {
  const la = lab(typeof a === 'string' ? parseHex(a) : a);
  const lb = lab(typeof b === 'string' ? parseHex(b) : b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}
