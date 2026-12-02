import { GLYPH_HEIGHT, GLYPH_WIDTH, glyph } from './font.js';
import { encodeJpeg, resize, type RawImage } from './image.js';

export interface SheetTile {
  image: RawImage;
  /** Drawn in the cell's top-left corner, e.g. `#3` or `p:3f9a`. */
  label: string;
}

export interface SheetOptions {
  /** Default `ceil(sqrt(n))`, always capped so the sheet is at most `maxWidth` wide. */
  columns?: number;
  /** Default 236. */
  cellWidth?: number;
  /** Default 314. */
  cellHeight?: number;
  /** Space between cells and around the grid. Default 8. */
  gap?: number;
  /** Default 1568. */
  maxWidth?: number;
  /** JPEG quality. Default 85. */
  quality?: number;
}

export const MAX_TILES = 36;
const BACKGROUND = [0x1a, 0x1a, 0x1a] as const;
const LABEL_SCALE = 3; // 5×7 glyphs drawn 3× = 21px tall, comfortably legible
const LABEL_PAD = 3;

/** One JPEG with every tile fitted (contain, centred) in its cell and numbered in the corner. */
export function renderSheet(tiles: SheetTile[], opts: SheetOptions = {}): Uint8Array {
  if (tiles.length === 0) throw new Error('renderSheet needs at least one tile');
  if (tiles.length > MAX_TILES) throw new Error(`renderSheet takes at most ${MAX_TILES} tiles, got ${tiles.length}`);
  const { gap = 8, maxWidth = 1568, quality = 85 } = opts;
  let cellWidth = opts.cellWidth ?? 236;
  let cellHeight = opts.cellHeight ?? 314;
  // A single column must still fit, so an oversized cell shrinks in proportion.
  const widest = Math.max(1, maxWidth - 2 * gap);
  if (cellWidth > widest) {
    cellHeight = Math.max(1, Math.round((cellHeight * widest) / cellWidth));
    cellWidth = widest;
  }

  const fits = Math.max(1, Math.floor((maxWidth - gap) / (cellWidth + gap)));
  const columns = Math.max(1, Math.min(opts.columns ?? Math.ceil(Math.sqrt(tiles.length)), fits, tiles.length));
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
    const scale = Math.min(cellWidth / tile.image.width, cellHeight / tile.image.height);
    const w = Math.max(1, Math.min(cellWidth, Math.round(tile.image.width * scale)));
    const h = Math.max(1, Math.min(cellHeight, Math.round(tile.image.height * scale)));
    blit(canvas, resize(tile.image, w, h), x0 + Math.floor((cellWidth - w) / 2), y0 + Math.floor((cellHeight - h) / 2));
    drawLabel(canvas, tile.label, x0, y0);
  });

  return encodeJpeg(canvas, quality);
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
  const advance = (GLYPH_WIDTH + 1) * LABEL_SCALE;
  const boxW = Math.min(dst.width - x0, label.length * advance - LABEL_SCALE + 2 * LABEL_PAD);
  const boxH = GLYPH_HEIGHT * LABEL_SCALE + 2 * LABEL_PAD;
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
              x0 + LABEL_PAD + n * advance + gx * LABEL_SCALE + dx,
              y0 + LABEL_PAD + gy * LABEL_SCALE + dy,
              255
            );
          }
        }
      });
    });
  });
}
