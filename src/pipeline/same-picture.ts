// Are two thumbnails the same picture? The second opinion `dedupe` asks for when two dhashes are close.
import { type RawImage, resize } from './image.js';

const GRID = 100;
const EDGE = GRID + 1;
/** The views compared are SIDE×SIDE cells. */
const SIDE = 32;
const CELLS = SIDE * SIDE;
const POINTS = SIDE + 1;
/** Red, green, blue, then their sum: alignment looks at the sum only, which is 3 times cheaper. */
const CHANNELS = 4;
const GREY = 3;
/** Most that a copy may have lost on each side, in hundredths of the image. */
const MAX_CROP = 5;
const COARSE = 2;
const MAX_PASSES = 4;

/** What a copy must reach. `local` is there because one region can differ in pictures that correlate well. */
interface Limits {
  correlation: number;
  local: number;
}
/*
 * Measured on 2026-12-23 on live thumbnails and synthetic badges with close dhashes. Whole images:
 * copies correlate at 0.946 or more and differ locally by 0.21 at most; different images reach 0.91
 * and start at 0.277. Content alone, enlarged: different glyphs in one disc start at 0.97 locally.
 */
const WHOLE_LIMITS: Limits = { correlation: 0.93, local: 0.25 };
const CONTENT_LIMITS: Limits = { correlation: 0.85, local: 0.6 };
/** Below this before any alignment, no small crop explains the difference. */
const HOPELESS = 0.4;
/** Below this after one pass of alignment, more passes do not help. */
const UNPROMISING = 0.8;
/** Largest difference of a colour channel's mean (0-255). Beyond it the copy was recoloured: another ref. */
const MAX_COLOUR_SHIFT = 24;
/** Mean squared deviation under which an image is flat: nothing to correlate. */
const FLAT = 1;
/** Side, in cells, of the block the local difference is averaged over. */
const BLOCK = 4;
/** How far (0-255) a pixel may be from the background and still belong to it: JPEG noise. */
const BACKGROUND_NOISE = 24;

/** Hundredths cut from the left, top, right and bottom. */
type Crop = [number, number, number, number];
const WHOLE: Crop = [0, 0, 0, 0];

/** Edges as shares (0-1) of the image. */
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** SIDE×SIDE cells of an image, or of a crop of it, with each channel's mean taken out. */
interface View {
  mean: number[];
  detail: Float64Array;
  /** Sum of the squared deviations. */
  energy: number;
}

/** An image prepared for comparing. */
export interface Print {
  img: RawImage;
  /** Summed-area table: the sum of each channel over the grid cells above and left of each grid point. */
  sums: Int32Array;
  colour: View;
  grey: View;
  /** What stands on a plain background; null when there is no such thing. Found on demand. */
  content?: { box: Box; print: Print } | null;
}

export function printOf(source: RawImage): Print {
  const img = opaque(source);
  const { data } = resize(img, GRID, GRID);
  const sums = new Int32Array(EDGE * EDGE * CHANNELS);
  const row = EDGE * CHANNELS;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = (y * GRID + x) * 4;
      const at = (y + 1) * row + (x + 1) * CHANNELS;
      const grey = data[i]! + data[i + 1]! + data[i + 2]!;
      for (let c = 0; c < CHANNELS; c++) {
        const value = c === GREY ? grey : data[i + c]!;
        sums[at + c] = value + sums[at + c - CHANNELS]! + sums[at + c - row]! - sums[at + c - row - CHANNELS]!;
      }
    }
  }
  return { img, sums, colour: viewOf(sums, WHOLE, 0, GREY), grey: viewOf(sums, WHOLE, GREY, 1) };
}

/** Transparency filled with white, or with black under light ink, so the ink always shows. */
function opaque(img: RawImage): RawImage {
  let ink = 0;
  let cover = 0;
  let clear = false;
  for (let i = 0; i < img.data.length; i += 4) {
    const alpha = img.data[i + 3]!;
    if (alpha < 255) clear = true;
    ink += ((img.data[i]! + img.data[i + 1]! + img.data[i + 2]!) / 3) * alpha;
    cover += alpha;
  }
  if (!clear) return img;
  const fill = cover > 0 && ink / cover > 127 ? 0 : 255;
  const data = new Uint8Array(img.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = img.data[i + 3]! / 255;
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(img.data[i + c]! * alpha + fill * (1 - alpha));
    data[i + 3] = 255;
  }
  return { ...img, data };
}

/** The cells of a crop, for `count` channels from `first`. */
function viewOf(sums: Int32Array, [left, top, right, bottom]: Crop, first: number, count: number): View {
  const w = (GRID - left - right) / SIDE;
  const h = (GRID - top - bottom) / SIDE;
  const mean: number[] = [];
  const detail = new Float64Array(CELLS * count);
  // The sums at the corners of every cell, interpolated between grid points.
  const corners = new Float64Array(POINTS * POINTS);
  let energy = 0;
  for (let c = 0; c < count; c++) {
    for (let j = 0; j < POINTS; j++) {
      const y = Math.min(GRID, top + j * h);
      const y0 = Math.min(GRID - 1, Math.floor(y));
      const fy = y - y0;
      for (let i = 0; i < POINTS; i++) {
        const x = Math.min(GRID, left + i * w);
        const x0 = Math.min(GRID - 1, Math.floor(x));
        const fx = x - x0;
        const o = (y0 * EDGE + x0) * CHANNELS + first + c;
        const below = o + EDGE * CHANNELS;
        const upper = sums[o]! * (1 - fx) + sums[o + CHANNELS]! * fx;
        const lower = sums[below]! * (1 - fx) + sums[below + CHANNELS]! * fx;
        corners[j * POINTS + i] = upper * (1 - fy) + lower * fy;
      }
    }
    const average = (corners[CELLS + 2 * SIDE]! - corners[SIDE * POINTS]! - corners[SIDE]! + corners[0]!) / (w * h * CELLS);
    mean.push(average);
    for (let j = 0; j < SIDE; j++) {
      for (let i = 0; i < SIDE; i++) {
        const o = j * POINTS + i;
        const sum = corners[o + POINTS + 1]! - corners[o + POINTS]! - corners[o + 1]! + corners[o]!;
        const d = sum / (w * h) - average;
        detail[(j * SIDE + i) * count + c] = d;
        energy += d * d;
      }
    }
  }
  return { mean, detail, energy };
}

/** 1 for the same picture up to brightness and contrast, 0 for unrelated ones. */
function correlation(a: View, b: View): number {
  let dot = 0;
  for (let i = 0; i < a.detail.length; i++) dot += a.detail[i]! * b.detail[i]!;
  return dot / Math.sqrt(a.energy * b.energy || 1);
}

/** The crop of `cropped` that best matches the whole of `whole`: one side at a time, coarse steps, then fine. */
function align(whole: Print, cropped: Print): Crop {
  const crop: Crop = [...WHOLE];
  let score = correlation(whole.grey, cropped.grey);
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = score;
    for (let side = 0; side < crop.length; side++) {
      const from = crop[side]!;
      let best = from;
      for (const cut of pass === 0 ? [COARSE, 2 * COARSE] : [from - 1, from + 1]) {
        if (cut < 0 || cut > MAX_CROP) continue;
        crop[side] = cut;
        const s = correlation(whole.grey, viewOf(cropped.sums, crop, GREY, 1));
        if (s > score) {
          score = s;
          best = cut;
        }
      }
      crop[side] = best;
    }
    if (score < UNPROMISING || (pass > 0 && score === before)) break;
  }
  return crop;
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

/** The box around what stands on a plain background; null when the border is not plain, or nothing does. */
function contentBox({ width, height, data }: RawImage): Box | null {
  const isBackground = (x: number, y: number): boolean => {
    const i = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) if (Math.abs(data[i + c]! - data[c]!) > BACKGROUND_NOISE) return false;
    return true;
  };
  for (let x = 0; x < width; x++) if (!isBackground(x, 0) || !isBackground(x, height - 1)) return null;
  for (let y = 0; y < height; y++) if (!isBackground(0, y) || !isBackground(width - 1, y)) return null;
  let [left, top, right, bottom] = [width, height, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isBackground(x, y)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  if (right === 0) return null;
  return { left: left / width, top: top / height, right: right / width, bottom: bottom / height };
}

function cutOut(img: RawImage, box: Box): RawImage {
  const left = Math.min(img.width - 1, Math.round(box.left * img.width));
  const top = Math.min(img.height - 1, Math.round(box.top * img.height));
  const width = Math.max(1, Math.min(img.width, Math.round(box.right * img.width)) - left);
  const height = Math.max(1, Math.min(img.height, Math.round(box.bottom * img.height)) - top);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * img.width + left) * 4;
    data.set(img.data.subarray(start, start + width * 4), y * width * 4);
  }
  return { width, height, data };
}

function contentOf(print: Print): Print['content'] {
  if (print.content === undefined) {
    const box = contentBox(print.img);
    print.content = box && { box, print: printOf(cutOut(print.img, box)) };
  }
  return print.content;
}

/** Whether `other`, or a crop of it, shows the whole of `whole`: that crop, or null. */
function match(whole: Print, other: Print, limits: Limits): Crop | null {
  const crop = align(whole, other);
  const view = viewOf(other.sums, crop, 0, GREY);
  const same = correlation(whole.colour, view) >= limits.correlation && localDifference(whole.colour, view) <= limits.local;
  return same ? crop : null;
}

/** Same as `match`, then the content alone, enlarged: a small logo fills too few cells of the whole image to tell an H from an N. */
function matchClosely(whole: Print, other: Print): boolean {
  const crop = match(whole, other, WHOLE_LIMITS);
  if (!crop) return false;
  const content = contentOf(whole);
  if (!content) return true;
  // The same box in `other`, so both sides show the same region.
  const [left, top, right, bottom] = crop.map((c) => c / GRID) as Crop;
  const { box } = content;
  const there = printOf(
    cutOut(other.img, {
      left: left + box.left * (1 - left - right),
      right: left + box.right * (1 - left - right),
      top: top + box.top * (1 - top - bottom),
      bottom: top + box.bottom * (1 - top - bottom),
    })
  );
  return match(content.print, there, CONTENT_LIMITS) !== null || match(there, content.print, CONTENT_LIMITS) !== null;
}

/** True for a copy: resized, re-encoded or cropped a little on any side. False for a recoloured one. */
export function samePicture(a: Print, b: Print): boolean {
  if (a.colour.mean.some((m, c) => Math.abs(m - b.colour.mean[c]!) > MAX_COLOUR_SHIFT)) return false;
  const flat = FLAT * CELLS * 3;
  if (a.colour.energy < flat || b.colour.energy < flat) return a.colour.energy < flat && b.colour.energy < flat;
  if (correlation(a.colour, b.colour) < HOPELESS) return false;
  // Either one may be the cropped copy.
  return matchClosely(a, b) || matchClosely(b, a);
}
