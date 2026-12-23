import { type Ref, refId } from '../core/types.js';
import { areaReduce, type RawImage } from './image.js';
import { type Print, printOf, samePicture } from './same-picture.js';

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

/**
 * Keeps the first occurrence of each look-alike. A ref is a repost when its dhash is within
 * `threshold` bits of one already kept (default 6, inclusive) and, when `pixels` holds both images,
 * their pixels agree too. The hash alone is not enough: on a flat background most of its bits are 0,
 * so any two centred logos look alike to it. Pass `pixels` (by `refId`) whenever they are at hand.
 * Refs without a dhash are always kept and never matched.
 */
export function dedupe(
  refs: Ref[],
  opts: { threshold?: number; pixels?: ReadonlyMap<string, RawImage> } = {}
): { kept: Ref[]; reposts: { ref: Ref; of: Ref }[] } {
  const { threshold = 6, pixels } = opts;
  const prints = new Map<string, Print | undefined>();
  const print = (ref: Ref): Print | undefined => {
    if (!prints.has(refId(ref))) {
      const img = pixels?.get(refId(ref));
      prints.set(refId(ref), img && printOf(img));
    }
    return prints.get(refId(ref));
  };
  const isRepost = (ref: Ref, of: Ref): boolean => {
    if (!ref.dhash || !of.dhash || hamming(ref.dhash, of.dhash) > threshold) return false;
    const a = print(ref);
    const b = print(of);
    return !a || !b || samePicture(a, b);
  };

  const kept: Ref[] = [];
  const reposts: { ref: Ref; of: Ref }[] = [];
  for (const ref of refs) {
    const original = kept.find((k) => isRepost(ref, k));
    if (original) reposts.push({ ref, of: original });
    else kept.push(ref);
  }
  return { kept, reposts };
}
