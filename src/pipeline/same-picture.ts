// Are two thumbnails the same picture? The second opinion `dedupe` asks for when two dhashes are close.
import { type RawImage, resize } from './image.js';

const GRID = 100;
const EDGE = GRID + 1;
/** The views compared are SIDE×SIDE cells. */
const SIDE = 32;
const CELLS = SIDE * SIDE;
const POINTS = SIDE + 1;
/** Most that a copy may have lost on each side, in hundredths of the image. */
const MAX_CROP = 5;
const MAX_PASSES = 4;

/*
 * The two limits were measured on 2026-12-23 on live Pinterest thumbnails and synthetic badges, for
 * pairs whose dhashes are within 6 bits. Copies (resized, re-encoded, cropped up to 5% on a side)
 * correlate at 0.946 or more and differ locally by 0.21 at most. Different images reach 0.91 and start
 * at 0.277. Different glyphs in the same disc reach 0.968, but start at 0.38: hence the second limit.
 */
const MIN_CORRELATION = 0.93;
const MAX_LOCAL_DIFFERENCE = 0.25;
/** Below this before any alignment, no small crop explains the difference. */
const HOPELESS = 0.4;
/** Below this after one pass of alignment, more passes do not help. */
const UNPROMISING = 0.7;
/** Largest difference of a colour channel's mean (0-255). Beyond it the copy was recoloured: another ref. */
const MAX_COLOUR_SHIFT = 24;
/** Mean squared deviation under which an image is flat: nothing to correlate. */
const FLAT = 1;
/** Side, in cells, of the block the local difference is averaged over. */
const BLOCK = 4;

/** Hundredths cut from the left, top, right and bottom. */
type Crop = [number, number, number, number];
const WHOLE: Crop = [0, 0, 0, 0];

/** SIDE×SIDE RGB cells of an image, or of a crop of it, with each channel's mean taken out. */
interface View {
  mean: [number, number, number];
  detail: Float64Array;
  /** Sum of the squared deviations. */
  energy: number;
}

/** An image prepared for comparing: a summed-area table, so the view of any crop is cheap. */
export interface Print {
  /** Sum of each channel over the grid cells above and left of each grid point. */
  sums: Float64Array;
  views: Map<string, View>;
}

/** Transparent pixels count as white, or black ink on transparency would be an all-black image. */
export function printOf(img: RawImage): Print {
  const { data } = resize(img, GRID, GRID);
  const sums = new Float64Array(EDGE * EDGE * 3);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = (y * GRID + x) * 4;
      const alpha = data[i + 3]! / 255;
      const at = ((y + 1) * EDGE + x + 1) * 3;
      for (let c = 0; c < 3; c++) {
        const value = data[i + c]! * alpha + 255 * (1 - alpha);
        sums[at + c] = value + sums[at + c - 3]! + sums[at + c - EDGE * 3]! - sums[at + c - EDGE * 3 - 3]!;
      }
    }
  }
  return { sums, views: new Map() };
}

function viewOf(print: Print, crop: Crop): View {
  const key = crop.join();
  let view = print.views.get(key);
  if (!view) {
    view = makeView(print.sums, crop);
    print.views.set(key, view);
  }
  return view;
}

function makeView(sums: Float64Array, [left, top, right, bottom]: Crop): View {
  const w = (GRID - left - right) / SIDE;
  const h = (GRID - top - bottom) / SIDE;
  // The sums at the corners of every cell, interpolated between grid points.
  const corners = new Float64Array(POINTS * POINTS * 3);
  for (let j = 0; j < POINTS; j++) {
    const y = Math.min(GRID, top + j * h);
    const y0 = Math.min(GRID - 1, Math.floor(y));
    const fy = y - y0;
    for (let i = 0; i < POINTS; i++) {
      const x = Math.min(GRID, left + i * w);
      const x0 = Math.min(GRID - 1, Math.floor(x));
      const fx = x - x0;
      for (let c = 0; c < 3; c++) {
        const o = (y0 * EDGE + x0) * 3 + c;
        const upper = sums[o]! * (1 - fx) + sums[o + 3]! * fx;
        const lower = sums[o + EDGE * 3]! * (1 - fx) + sums[o + EDGE * 3 + 3]! * fx;
        corners[(j * POINTS + i) * 3 + c] = upper * (1 - fy) + lower * fy;
      }
    }
  }
  const mean: View['mean'] = [0, 0, 0];
  const detail = new Float64Array(CELLS * 3);
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      for (let c = 0; c < 3; c++) {
        const o = (j * POINTS + i) * 3 + c;
        const below = o + POINTS * 3;
        const value = (corners[below + 3]! - corners[below]! - corners[o + 3]! + corners[o]!) / (w * h);
        detail[(j * SIDE + i) * 3 + c] = value;
        mean[c]! += value / CELLS;
      }
    }
  }
  let energy = 0;
  for (let i = 0; i < detail.length; i++) {
    const d = detail[i]! - mean[i % 3]!;
    detail[i] = d;
    energy += d * d;
  }
  return { mean, detail, energy };
}

/** 1 for the same picture up to brightness and contrast, 0 for unrelated ones. */
function correlation(a: View, b: View): number {
  let dot = 0;
  for (let i = 0; i < a.detail.length; i++) dot += a.detail[i]! * b.detail[i]!;
  return dot / Math.sqrt(a.energy * b.energy || 1);
}

/** The view of `cropped` that best matches the whole of `whole`, moving one side at a time. */
function align(whole: View, cropped: Print): { view: View; score: number } {
  const crop: Crop = [...WHOLE];
  let score = correlation(whole, viewOf(cropped, crop));
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = score;
    for (let side = 0; side < crop.length; side++) {
      let best = crop[side]!;
      for (let cut = 0; cut <= MAX_CROP; cut++) {
        crop[side] = cut;
        const s = correlation(whole, viewOf(cropped, crop));
        if (s > score) {
          score = s;
          best = cut;
        }
      }
      crop[side] = best;
    }
    if (score === before || score < UNPROMISING) break;
  }
  return { view: viewOf(cropped, crop), score };
}

/** The worst BLOCK×BLOCK difference (RMS), as a share of the picture's strongest detail. */
function localDifference(a: View, b: View): number {
  const gain = Math.sqrt(a.energy / (b.energy || 1));
  const squared = new Float64Array(CELLS);
  let peak = 0;
  for (let i = 0; i < a.detail.length; i++) {
    peak = Math.max(peak, Math.abs(a.detail[i]!));
    squared[Math.floor(i / 3)]! += (a.detail[i]! - b.detail[i]! * gain) ** 2 / 3;
  }
  let worst = 0;
  for (let y = 0; y <= SIDE - BLOCK; y++) {
    for (let x = 0; x <= SIDE - BLOCK; x++) {
      let sum = 0;
      for (let j = 0; j < BLOCK; j++) for (let i = 0; i < BLOCK; i++) sum += squared[(y + j) * SIDE + x + i]!;
      worst = Math.max(worst, sum / (BLOCK * BLOCK));
    }
  }
  return Math.sqrt(worst) / (peak || 1);
}

/** True for a copy: resized, re-encoded or cropped a little on any side. False for a recoloured one. */
export function samePicture(a: Print, b: Print): boolean {
  const wholeA = viewOf(a, WHOLE);
  const wholeB = viewOf(b, WHOLE);
  if (wholeA.mean.some((m, c) => Math.abs(m - wholeB.mean[c]!) > MAX_COLOUR_SHIFT)) return false;
  const flat = FLAT * CELLS * 3;
  if (wholeA.energy < flat || wholeB.energy < flat) return wholeA.energy < flat && wholeB.energy < flat;
  if (correlation(wholeA, wholeB) < HOPELESS) return false;
  // Either one may be the cropped copy.
  const matches = (whole: View, other: Print): boolean => {
    const { view, score } = align(whole, other);
    return score >= MIN_CORRELATION && localDifference(whole, view) <= MAX_LOCAL_DIFFERENCE;
  };
  return matches(wholeA, b) || matches(wholeB, a);
}
