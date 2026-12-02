import type { RawImage } from './image.js';

type Vec = [number, number, number];

const SAMPLE = 64;
const MERGE_DELTA_E = 8;
const SEED = 0x5eed;
const MAX_ITERATIONS = 24;
const MAX_DISTINCT = 128;
const COMPRESS_TO = 64;
const COMPRESS_ITERATIONS = 8;

function srgbToLinear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** sRGB (0-255) to CIE L*a*b* under D65. */
function rgbToLab(r: number, g: number, b: number): Vec {
  const [lr, lg, lb] = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047);
  const y = f(0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb);
  const z = f((0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const dist2 = (a: Vec, b: Vec) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** CIE76 colour difference. */
export function deltaE76(a: Vec, b: Vec): number {
  return Math.sqrt(dist2(a, b));
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function parseHex(hex: string): Vec {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Vec;
}

/** Small seeded PRNG (mulberry32), so a palette is a pure function of the pixels. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A weighted colour: summed RGB over `weight` pixels (or palette votes). */
interface Bucket {
  weight: number;
  r: number;
  g: number;
  b: number;
}

const mean = (b: Bucket): Vec => [b.r / b.weight, b.g / b.weight, b.b / b.weight];
const labOf = (b: Bucket) => rgbToLab(...mean(b));

/** Merges buckets closer than ΔE76 8 (nearest pair first), then orders by weight, then hex. */
function mergeClose(buckets: Bucket[]): Bucket[] {
  const list = buckets.map((b) => ({ ...b }));
  for (;;) {
    let best: [number, number] | undefined;
    let bestD = MERGE_DELTA_E;
    const labs = list.map(labOf);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const d = deltaE76(labs[i]!, labs[j]!);
        if (d < bestD) {
          bestD = d;
          best = [i, j];
        }
      }
    }
    if (!best) break;
    const [i, j] = best;
    const a = list[i]!;
    const b = list[j]!;
    a.weight += b.weight;
    a.r += b.r;
    a.g += b.g;
    a.b += b.b;
    list.splice(j, 1);
  }
  const hexOf = (b: Bucket) => toHex(...mean(b));
  return list.sort((a, b) => b.weight - a.weight || (hexOf(a) < hexOf(b) ? -1 : 1));
}

/**
 * Up to `k` dominant `#rrggbb` colours, most frequent first. K-means in L*a*b* over at most
 * 64×64 pixels (alpha < 128 ignored), seeded k-means++ start so the same pixels always give the
 * same palette. Centres closer than ΔE76 8 are merged, so a flat image gives a single colour.
 */
export function palette(img: RawImage, k = 5): string[] {
  if (k < 1) return [];
  // Nearest-pixel sampling (not averaging) so the palette holds colours that really are in the
  // image, not blends along edges.
  const scale = Math.min(1, SAMPLE / img.width, SAMPLE / img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const rgb: Vec[] = [];
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const i = (sy * img.width + Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / w))) * 4;
      if (img.data[i + 3]! >= 128) rgb.push([img.data[i]!, img.data[i + 1]!, img.data[i + 2]!]);
    }
  }
  if (rgb.length === 0) return [];
  const labs = rgb.map((c) => rgbToLab(...c));

  // k-means++ initialisation.
  const rand = prng(SEED);
  const centres: Vec[] = [labs[Math.floor(rand() * labs.length)]!];
  const nearest = labs.map((p) => dist2(p, centres[0]!));
  while (centres.length < Math.min(k, labs.length)) {
    const total = nearest.reduce((s, d) => s + d, 0);
    if (total === 0) break; // every pixel already sits on a centre
    let target = rand() * total;
    let pick = 0;
    for (; pick < labs.length - 1; pick++) {
      target -= nearest[pick]!;
      if (target <= 0) break;
    }
    centres.push(labs[pick]!);
    for (let i = 0; i < labs.length; i++) nearest[i] = Math.min(nearest[i]!, dist2(labs[i]!, labs[pick]!));
  }

  const assign = new Int32Array(labs.length).fill(-1);
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let moved = false;
    for (let i = 0; i < labs.length; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centres.length; c++) {
        const d = dist2(labs[i]!, centres[c]!);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (assign[i] !== best) {
        assign[i] = best;
        moved = true;
      }
    }
    if (!moved) break;
    const sums = centres.map(() => ({ n: 0, v: [0, 0, 0] as Vec }));
    for (let i = 0; i < labs.length; i++) {
      const s = sums[assign[i]!]!;
      s.n++;
      s.v[0] += labs[i]![0];
      s.v[1] += labs[i]![1];
      s.v[2] += labs[i]![2];
    }
    sums.forEach((s, c) => {
      if (s.n > 0) centres[c] = [s.v[0] / s.n, s.v[1] / s.n, s.v[2] / s.n];
    });
  }

  const buckets: Bucket[] = centres.map(() => ({ weight: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < rgb.length; i++) {
    const b = buckets[assign[i]!]!;
    b.weight++;
    b.r += rgb[i]![0];
    b.g += rgb[i]![1];
    b.b += rgb[i]![2];
  }
  return mergeClose(buckets.filter((b) => b.weight > 0))
    .slice(0, k)
    .map((b) => toHex(...mean(b)));
}

/**
 * Weighted k-means in L*a*b* (seeded k-means++ start, fixed iterations): every bucket goes to
 * exactly one centre, and a centre carries the summed weight and RGB of its members, so no
 * weight is lost. `buckets` must already be in a deterministic order.
 */
function compress(buckets: Bucket[], k: number): Bucket[] {
  const labs = buckets.map(labOf);
  const rand = prng(SEED);
  const centres: Vec[] = [labs[0]!]; // the heaviest bucket
  const nearest = labs.map((p) => dist2(p, centres[0]!));
  while (centres.length < Math.min(k, labs.length)) {
    const total = buckets.reduce((sum, b, i) => sum + b.weight * nearest[i]!, 0);
    if (total === 0) break;
    let target = rand() * total;
    let pick = 0;
    for (; pick < labs.length - 1; pick++) {
      target -= buckets[pick]!.weight * nearest[pick]!;
      if (target <= 0) break;
    }
    centres.push(labs[pick]!);
    for (let i = 0; i < labs.length; i++) nearest[i] = Math.min(nearest[i]!, dist2(labs[i]!, labs[pick]!));
  }

  const assign = new Int32Array(labs.length);
  for (let iter = 0; iter <= COMPRESS_ITERATIONS; iter++) {
    for (let i = 0; i < labs.length; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centres.length; c++) {
        const d = dist2(labs[i]!, centres[c]!);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
    }
    if (iter === COMPRESS_ITERATIONS) break;
    const sums = centres.map(() => ({ w: 0, v: [0, 0, 0] as Vec }));
    for (let i = 0; i < labs.length; i++) {
      const s = sums[assign[i]!]!;
      const w = buckets[i]!.weight;
      s.w += w;
      for (let d = 0; d < 3; d++) s.v[d]! += labs[i]![d]! * w;
    }
    sums.forEach((s, c) => {
      if (s.w > 0) centres[c] = [s.v[0] / s.w, s.v[1] / s.w, s.v[2] / s.w];
    });
  }

  const out: Bucket[] = centres.map(() => ({ weight: 0, r: 0, g: 0, b: 0 }));
  buckets.forEach((b, i) => {
    const o = out[assign[i]!]!;
    o.weight += b.weight;
    o.r += b.r;
    o.g += b.g;
    o.b += b.b;
  });
  return out.filter((b) => b.weight > 0);
}

/**
 * The palette of a set of palettes: every colour votes with a weight that falls with its rank in
 * its own palette (first = 1, second = 1/2, …); close colours (ΔE76 < 8) pool their votes.
 */
export function mergePalettes(palettes: string[][], k = 5): string[] {
  // Identical colours pool first (what the nearest-pair merge would do at distance 0). If more
  // than MAX_DISTINCT remain, they are compressed to COMPRESS_TO weighted centres, so the exact
  // merge (cubic) stays cheap and no vote loses its weight.
  const pooled = new Map<string, Bucket>();
  for (const p of palettes) {
    p.forEach((raw, rank) => {
      const hex = raw.toLowerCase();
      const w = 1 / (rank + 1);
      const [r, g, b] = parseHex(hex);
      const into = pooled.get(hex);
      if (into) {
        into.weight += w;
        into.r += r * w;
        into.g += g * w;
        into.b += b * w;
      } else {
        pooled.set(hex, { weight: w, r: r * w, g: g * w, b: b * w });
      }
    });
  }
  let votes = [...pooled.entries()]
    .sort(([ha, a], [hb, b]) => b.weight - a.weight || (ha < hb ? -1 : 1))
    .map(([, b]) => b);
  if (votes.length > MAX_DISTINCT) votes = compress(votes, COMPRESS_TO);
  return mergeClose(votes)
    .slice(0, Math.max(0, k))
    .map((b) => toHex(...mean(b)));
}
