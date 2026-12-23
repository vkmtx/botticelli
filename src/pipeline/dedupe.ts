import type { Ref } from '../core/types.js';
import { areaReduce, type RawImage, resize } from './image.js';

/**
 * 64-bit difference hash: 9×8 grayscale (area-averaged), one bit per horizontal neighbour pair,
 * set when the left pixel is brighter than the right. 16 lowercase hex characters.
 */
export function dhash(img: RawImage): string {
  const w = 9;
  const h = 8;
  // areaReduce only shrinks, so tiny images are first stretched by pixel repetition.
  const small = areaReduce(upsampleTo(img, w, h), w, h);
  const gray = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return 0.299 * small.data[i]! + 0.587 * small.data[i + 1]! + 0.114 * small.data[i + 2]!;
  };
  let bits = 0n;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      bits = (bits << 1n) | (gray(x, y) > gray(x + 1, y) ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

function upsampleTo(img: RawImage, minW: number, minH: number): RawImage {
  const fx = Math.max(1, Math.ceil(minW / img.width));
  const fy = Math.max(1, Math.ceil(minH / img.height));
  if (fx === 1 && fy === 1) return img;
  const width = img.width * fx;
  const height = img.height * fy;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (Math.floor(y / fy) * img.width + Math.floor(x / fx)) * 4;
      data.set(img.data.subarray(s, s + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** Number of differing bits between two dhashes. */
export function hamming(a: string, b: string): number {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (bits) {
    n += Number(bits & 1n);
    bits >>= 1n;
  }
  return n;
}

const SIDE = 32;
const CELLS = SIDE * SIDE;
/**
 * Measured on 2026-12-22 over 272 live thumbnails: real reposts correlate at 0.999 or more, different
 * images whose hashes are within 6 bits at 0.87 or less.
 */
const MIN_CORRELATION = 0.9;
/** Largest mean difference of one colour channel (0-255). Beyond it the copy was recoloured: another ref. */
const MAX_COLOUR_SHIFT = 24;
/** Mean squared deviation per channel sample below which an image has no content to correlate. */
const FLAT = 1;

/** An image as a 32×32 RGB grid with each channel's mean taken out. */
interface Fingerprint {
  mean: [number, number, number];
  /** `CELLS * 3` deviations from the mean. */
  detail: Float64Array;
  /** Sum of the squared deviations. */
  energy: number;
}

function fingerprint(img: RawImage): Fingerprint {
  const { data } = resize(img, SIDE, SIDE);
  const mean: Fingerprint['mean'] = [0, 0, 0];
  for (let i = 0; i < CELLS; i++) for (let c = 0; c < 3; c++) mean[c]! += data[i * 4 + c]! / CELLS;
  const detail = new Float64Array(CELLS * 3);
  let energy = 0;
  for (let i = 0; i < CELLS; i++) {
    for (let c = 0; c < 3; c++) {
      const d = data[i * 4 + c]! - mean[c]!;
      detail[i * 3 + c] = d;
      energy += d * d;
    }
  }
  return { mean, detail, energy };
}

/** Same colours overall, and the same picture once the background is taken out. */
function samePicture(a: Fingerprint, b: Fingerprint): boolean {
  if (a.mean.some((m, c) => Math.abs(m - b.mean[c]!) > MAX_COLOUR_SHIFT)) return false;
  const flat = FLAT * CELLS * 3;
  if (a.energy < flat || b.energy < flat) return a.energy < flat && b.energy < flat;
  let dot = 0;
  for (let i = 0; i < a.detail.length; i++) dot += a.detail[i]! * b.detail[i]!;
  return dot / Math.sqrt(a.energy * b.energy) >= MIN_CORRELATION;
}

/**
 * Keeps the first occurrence of each look-alike. A ref is a repost when its dhash is within
 * `threshold` bits of one already kept (default 6, inclusive) and, when `pixels` holds both images,
 * their pixels agree too. The hash alone is not enough: on a flat background most of its bits are 0,
 * so any two centred logos look alike to it. Pass `pixels` (by `ref.key`) whenever they are at hand.
 * Refs without a dhash are always kept and never matched.
 */
export function dedupe(
  refs: Ref[],
  opts: { threshold?: number; pixels?: ReadonlyMap<string, RawImage> } = {}
): { kept: Ref[]; reposts: { ref: Ref; of: string }[] } {
  const { threshold = 6, pixels } = opts;
  const prints = new Map<string, Fingerprint | undefined>();
  const printOf = (ref: Ref): Fingerprint | undefined => {
    if (!prints.has(ref.key)) {
      const img = pixels?.get(ref.key);
      prints.set(ref.key, img && fingerprint(img));
    }
    return prints.get(ref.key);
  };
  const isRepost = (ref: Ref, of: Ref): boolean => {
    if (!ref.dhash || !of.dhash || hamming(ref.dhash, of.dhash) > threshold) return false;
    const a = printOf(ref);
    const b = printOf(of);
    return !a || !b || samePicture(a, b);
  };

  const kept: Ref[] = [];
  const reposts: { ref: Ref; of: string }[] = [];
  for (const ref of refs) {
    const original = kept.find((k) => isRepost(ref, k));
    if (original) reposts.push({ ref, of: original.key });
    else kept.push(ref);
  }
  return { kept, reposts };
}
