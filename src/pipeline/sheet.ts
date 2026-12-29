import { GLYPH_HEIGHT, GLYPH_WIDTH, glyph } from './font.js';
import { encodeJpeg, resize, type RawImage } from './image.js';

export interface SheetTile {
  image: RawImage;
  /** Drawn in the cell's top-left corner, e.g. `#3` or `p:3f9a`. */
  label: string;
}

export interface SheetOptions {
  /**
   * Default: the number that gives the largest tiles inside `maxWidth` × `maxHeight`, and `ceil(sqrt(n))`
   * or the closest to it when several do. A given number is capped to what fits `maxWidth`.
   */
  columns?: number;
  /** Default 236. Cells shrink, in proportion, when the sheet would not fit. */
  cellWidth?: number;
  /** Default 314. */
  cellHeight?: number;
  /**
   * The cells take the tiles' own proportions and no tile is enlarged; `cellWidth` and `cellHeight` are
   * then only upper bounds. For a few tiles: all cells are one size, so mixed shapes leave bars.
   */
  shapeToContent?: boolean;
  /** Space between cells and around the grid. Default 8. */
  gap?: number;
  /** Default 1568, the long edge a model reads without scaling the image down. */
  maxWidth?: number;
  /** Default 1568. */
  maxHeight?: number;
  /** JPEG quality. Default 85. */
  quality?: number;
}

export const MAX_TILES = 36;
const BACKGROUND = [0x1a, 0x1a, 0x1a] as const;
const LABEL_SCALE = 3; // 5×7 glyphs drawn 3× = 21px tall, comfortably legible
const LABEL_PAD = 3;
const LABEL_ADVANCE = (GLYPH_WIDTH + 1) * LABEL_SCALE;
const LABEL_HEIGHT = GLYPH_HEIGHT * LABEL_SCALE + 2 * LABEL_PAD;
const labelWidth = (label: string) => label.length * LABEL_ADVANCE - LABEL_SCALE + 2 * LABEL_PAD;

/**
 * One JPEG with every tile fitted (contain, centred) in its cell and numbered in the corner, never wider
 * than `maxWidth` or taller than `maxHeight`.
 */
export function renderSheet(tiles: SheetTile[], opts: SheetOptions = {}): Uint8Array {
  if (tiles.length === 0) throw new Error('renderSheet needs at least one tile');
  if (tiles.length > MAX_TILES) throw new Error(`renderSheet takes at most ${MAX_TILES} tiles, got ${tiles.length}`);
  const { gap = 8, quality = 85, shapeToContent = false } = opts;
  const { columns, cellWidth, cellHeight } = layout(tiles, opts);
  const rows = Math.ceil(tiles.length / columns);
  const width = columns * cellWidth + (columns + 1) * gap;
  const height = rows * cellHeight + (rows + 1) * gap;

  const canvas: RawImage = { width, height, data: new Uint8Array(width * height * 4) };
  for (let i = 0; i < canvas.data.length; i += 4) {
    canvas.data[i] = BACKGROUND[0];
    canvas.data[i + 1] = BACKGROUND[1];
    canvas.data[i + 2] = BACKGROUND[2];
    canvas.data[i + 3] = 255;
  }

  tiles.forEach((tile, i) => {
    const x0 = gap + (i % columns) * (cellWidth + gap);
    const y0 = gap + Math.floor(i / columns) * (cellHeight + gap);
    const fit = Math.min(cellWidth / tile.image.width, cellHeight / tile.image.height);
    const scale = shapeToContent ? Math.min(1, fit) : fit;
    const w = Math.max(1, Math.min(cellWidth, Math.round(tile.image.width * scale)));
    const h = Math.max(1, Math.min(cellHeight, Math.round(tile.image.height * scale)));
    blit(canvas, resize(tile.image, w, h), x0 + Math.floor((cellWidth - w) / 2), y0 + Math.floor((cellHeight - h) / 2));
    drawLabel(canvas, tile.label, x0, y0);
  });

  return encodeJpeg(canvas, quality);
}

interface Layout {
  columns: number;
  cellWidth: number;
  cellHeight: number;
}

/** The columns and cell size that keep the sheet inside its box with the largest tiles. */
function layout(tiles: SheetTile[], opts: SheetOptions): Layout {
  const { gap = 8, maxWidth = 1568, maxHeight = 1568, shapeToContent = false } = opts;
  const { cellWidth = 236, cellHeight = 314 } = opts;
  const n = tiles.length;
  const square = Math.ceil(Math.sqrt(n));
  let candidates = Array.from({ length: n }, (_, i) => i + 1);
  if (opts.columns !== undefined) {
    const fits = shapeToContent ? n : Math.floor((maxWidth - gap) / (cellWidth + gap));
    candidates = [Math.max(1, Math.min(opts.columns, fits, n))];
  }
  // Ties go to the number closest to a square grid: the sort puts it first.
  candidates.sort((a, b) => Math.abs(a - square) - Math.abs(b - square) || a - b);

  /** How far a `width` × `height` tile must shrink to sit in `w` × `h`; never above 1. */
  const shrink = (width: number, height: number, w: number, h: number) => Math.min(1, w / width, h / height);

  let best: { score: number; columns: number; width: number; height: number } | undefined;
  for (const columns of candidates) {
    const rows = Math.ceil(n / columns);
    // The most one cell can take with this many columns.
    const width = Math.floor((maxWidth - (columns + 1) * gap) / columns);
    const height = Math.floor((maxHeight - (rows + 1) * gap) / rows);
    if (width < 1 || height < 1) continue;
    // Shaped cells are chosen by the area the images get in the box, whatever the cell bounds, so that
    // wider bounds never show a tile smaller.
    const score = shapeToContent
      ? tiles.reduce((sum, { image }) => sum + image.width * image.height * shrink(image.width, image.height, width, height) ** 2, 0)
      : shrink(cellWidth, cellHeight, width, height);
    if (!best || score > best.score + 1e-9) best = { score, columns, width, height };
  }
  if (!best) throw new Error(`${n} tiles do not fit in ${maxWidth}×${maxHeight}`);
  const { columns, width, height } = best;

  if (!shapeToContent) {
    const k = shrink(cellWidth, cellHeight, width, height);
    // The epsilon keeps a side that fills the box exactly from rounding down a pixel.
    const side = (v: number) => Math.max(1, Math.floor(v * k + 1e-9));
    return { columns, cellWidth: side(cellWidth), cellHeight: side(cellHeight) };
  }

  const sizes = tiles.map(({ image }) => {
    const k = shrink(image.width, image.height, Math.min(width, cellWidth), Math.min(height, cellHeight));
    return { width: Math.round(image.width * k), height: Math.round(image.height * k) };
  });
  // A cell still holds its whole label, so a narrow image does not cut its own number.
  return {
    columns,
    cellWidth: Math.max(1, ...sizes.map((s) => s.width), ...tiles.map((t) => Math.min(width, labelWidth(t.label)))),
    cellHeight: Math.max(1, ...sizes.map((s) => s.height), Math.min(height, LABEL_HEIGHT)),
  };
}

/** Copies `src` onto `dst`, blending any transparency over what is already there. */
function blit(dst: RawImage, src: RawImage, x0: number, y0: number): void {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const s = (y * src.width + x) * 4;
      const d = ((y0 + y) * dst.width + x0 + x) * 4;
      const a = src.data[s + 3]! / 255;
      for (let c = 0; c < 3; c++) dst.data[d + c] = Math.round(src.data[s + c]! * a + dst.data[d + c]! * (1 - a));
    }
  }
}

/** White glyphs on a black box, anchored at the cell's top-left corner. */
function drawLabel(dst: RawImage, label: string, x0: number, y0: number): void {
  const boxW = Math.min(dst.width - x0, labelWidth(label));
  const boxH = LABEL_HEIGHT;
  const paint = (x: number, y: number, v: number) => {
    if (x >= dst.width || y >= dst.height) return;
    const i = (y * dst.width + x) * 4;
    dst.data[i] = dst.data[i + 1] = dst.data[i + 2] = v;
  };
  for (let y = 0; y < boxH; y++) for (let x = 0; x < boxW; x++) paint(x0 + x, y0 + y, 0);
  [...label].forEach((ch, n) => {
    glyph(ch).forEach((row, gy) => {
      [...row].forEach((bit, gx) => {
        if (bit !== '1') return;
        for (let dy = 0; dy < LABEL_SCALE; dy++) {
          for (let dx = 0; dx < LABEL_SCALE; dx++) {
            paint(
              x0 + LABEL_PAD + n * LABEL_ADVANCE + gx * LABEL_SCALE + dx,
              y0 + LABEL_PAD + gy * LABEL_SCALE + dy,
              255
            );
          }
        }
      });
    });
  });
}
