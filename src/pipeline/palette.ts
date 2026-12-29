import type { RawImage } from './image.js';

type Vec = [number, number, number];

const SAMPLE = 64;
/** k-means runs with more centres than colours asked for, so that unlike colours don't share one. */
const SEGMENTS = 16;
/** A colour is the mean of its cluster's pixels this close to it, not of the whole cluster. */
const CORE_DELTA_E = 9;
/** Within ΔE 10 of a colour there must be at least this share of the pixels. */
const SUPPORT_DELTA_E = 10;
const TINY_SHARE = 0.01;
/**
 * A blend along an edge is small, only a line, and lies between the two colours of the edge. A
 * cluster under this share that is all of that is not a colour.
 */
const SMALL_SHARE = 0.04;
/** How far outside that range, in luma or chroma (0-255), a blend may fall after JPEG. */
const MIX_TOLERANCE = 12;
/** Grain spreads one area over many shades: clusters this close to its colour can be part of it. */
const SHADE_DELTA_E = 25;
/**
 * Two such clusters are pieces of one spread when their own spreads (RMS, added up) reach this share of the
 * distance between them. Grain fills the space between its pieces; the tones of a pattern leave a gap.
 */
const SPREAD_REACH = 0.6;
/** An unchosen colour this close to a chosen one counts towards that one's dominance. */
const ABSORB_DELTA_E = 25;
const MERGE_DELTA_E = 8;
const SEED = 0x5eed;
const MAX_ITERATIONS = 10;
/** Over this many pixels, k-means fits its centres on half of them, to stay fast. */
const FIT_ALL = 1024;
const MAX_DISTINCT = 128;
const COMPRESS_TO = 64;
const COMPRESS_ITERATIONS = 8;

function toLinear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Pixels are whole numbers, so the power is worked out once for each. */
const LINEAR = Array.from({ length: 256 }, (_, v) => toLinear(v));
const srgbToLinear = (v: number) => (Number.isInteger(v) ? LINEAR[v]! : toLinear(v));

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
  /** Indices of the sampled pixels, when the bucket is a cluster of them. */
  members?: number[];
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
    if (a.members) a.members = a.members.concat(b.members ?? []);
    list.splice(j, 1);
  }
  const hexOf = (b: Bucket) => toHex(...mean(b));
  return list.sort((a, b) => b.weight - a.weight || (hexOf(a) < hexOf(b) ? -1 : 1));
}

/**
 * K-means with a seeded k-means++ start: the cluster index of every pixel. The centres of a
 * large sample are fitted on half of it, and then every pixel joins its nearest one.
 */
function cluster(labs: Vec[], k: number): Int32Array {
  const rand = prng(SEED);
  let fit = labs;
  if (labs.length > FIT_ALL) {
    // One of each two neighbours, at random: a fixed step would see only one colour of a pattern
    // that repeats in step with the sample.
    fit = [];
    for (let i = 0; i < labs.length; i += 2) fit.push(labs[Math.min(labs.length - 1, i + (rand() < 0.5 ? 0 : 1))]!);
  }
  // k-means++ initialisation.
  const centres: Vec[] = [fit[Math.floor(rand() * fit.length)]!];
  const nearest = fit.map((p) => dist2(p, centres[0]!));
  while (centres.length < Math.min(k, fit.length)) {
    const total = nearest.reduce((s, d) => s + d, 0);
    if (total === 0) break; // every pixel already sits on a centre
    let target = rand() * total;
    let pick = 0;
    for (; pick < fit.length - 1; pick++) {
      target -= nearest[pick]!;
      if (target <= 0) break;
    }
    centres.push(fit[pick]!);
    for (let i = 0; i < fit.length; i++) nearest[i] = Math.min(nearest[i]!, dist2(fit[i]!, fit[pick]!));
  }

  // One flat array: finding the nearest centre is most of the cost of a palette.
  const flat = Float64Array.from(centres.flat());
  const closest = ([l, a, b]: Vec) => {
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < flat.length; c += 3) {
      const dl = l - flat[c]!;
      const da = a - flat[c + 1]!;
      const db = b - flat[c + 2]!;
      const d = dl * dl + da * da + db * db;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best / 3;
  };

  const assign = new Int32Array(fit.length).fill(-1);
  const sums = new Float64Array(flat.length);
  const counts = new Int32Array(centres.length);
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let moved = false;
    sums.fill(0);
    counts.fill(0);
    for (let i = 0; i < fit.length; i++) {
      const p = fit[i]!;
      const c = closest(p);
      sums[c * 3]! += p[0];
      sums[c * 3 + 1]! += p[1];
      sums[c * 3 + 2]! += p[2];
      counts[c]!++;
      if (assign[i] !== c) {
        assign[i] = c;
        moved = true;
      }
    }
    if (!moved) break;
    for (let c = 0; c < centres.length; c++) {
      if (counts[c]! > 0) for (let d = 0; d < 3; d++) flat[c * 3 + d] = sums[c * 3 + d]! / counts[c]!;
    }
  }
  return Int32Array.from(labs, closest);
}

/** Does any pixel of cluster `label` have its four neighbours in the same cluster? */
function coversArea(members: number[], label: Int32Array, cell: number[], grid: Int32Array, w: number): boolean {
  return members.some((i) => {
    const p = cell[i]!;
    const around = [p % w > 0 ? p - 1 : -1, p % w < w - 1 ? p + 1 : -1, p - w, p + w];
    // Outside the image, or transparent, says nothing against it.
    return around.every((q) => (grid[q] ?? -1) < 0 || label[grid[q]!] === label[i]);
  });
}

/**
 * A grainy area may be in clusters that are each small and full of holes, and that look like
 * blends of each other. So the clusters that are no colour `alone` are joined around one shade
 * and judged together: when they hold `large` pixels and cover an area, they are one colour.
 * Only pieces that run into each other are joined, so the tones of a small pattern stay apart.
 */
function joinShades(
  clusters: Bucket[],
  alone: Bucket[],
  label: Int32Array,
  labs: Vec[],
  large: number,
  covers: (members: number[], label: Int32Array) => boolean
): { areas: Bucket[]; rest: Bucket[] } {
  const areas = [...alone];
  let rest = clusters.filter((b) => !areas.includes(b));
  const spread = new Map(
    rest.map((b) => {
      const centre = labOf(b);
      return [b, Math.sqrt(b.members!.reduce((sum, i) => sum + dist2(labs[i]!, centre), 0) / b.members!.length)];
    })
  );
  const touch = (a: Bucket, b: Bucket) => spread.get(a)! + spread.get(b)! >= SPREAD_REACH * deltaE76(labOf(a), labOf(b));
  for (const seed of [...rest]) {
    if (!rest.includes(seed)) continue;
    const centre = labOf(seed);
    const near = rest.filter((b) => deltaE76(labOf(b), centre) <= SHADE_DELTA_E);
    const shades = [seed];
    for (const from of shades) shades.push(...near.filter((b) => !shades.includes(b) && touch(from, b)));
    if (shades.length < 2 || shades.reduce((sum, b) => sum + b.weight, 0) < large) continue;
    const joined: Bucket = { weight: 0, r: 0, g: 0, b: 0, members: shades.flatMap((b) => b.members!) };
    for (const b of shades) {
      joined.weight += b.weight;
      joined.r += b.r;
      joined.g += b.g;
      joined.b += b.b;
    }
    const merged = label.slice();
    for (const i of joined.members!) merged[i] = clusters.length; // a label no cluster has
    if (!covers(joined.members!, merged)) continue;
    areas.push(joined);
    rest = rest.filter((b) => !shades.includes(b));
  }
  return { areas, rest };
}

/**
 * The colour of a cluster: the mean of its pixels near its mean (near its most central pixel
 * when the mean falls in a gap), so it is a colour of the image and not a mix of several.
 */
function coreColour(members: number[], rgb: Vec[], labs: Vec[], centre: Vec): Vec {
  const around = (to: Vec) => members.filter((i) => dist2(labs[i]!, to) <= CORE_DELTA_E ** 2);
  let core = around(centre);
  if (core.length === 0) {
    const medoid = members.reduce((a, b) => (dist2(labs[b]!, centre) < dist2(labs[a]!, centre) ? b : a));
    core = around(labs[medoid]!);
  }
  const sum: Vec = [0, 0, 0];
  for (const i of core) for (let d = 0; d < 3; d++) sum[d]! += rgb[i]![d]!;
  return [sum[0] / core.length, sum[1] / core.length, sum[2] / core.length];
}

/** RGB to the luma and chroma that JPEG stores. */
function toYcc([r, g, b]: Vec): Vec {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [y, (b - y) * 0.564, (r - y) * 0.713];
}

/**
 * Is `colour` a mix of two of the `others`? Its chroma lies near the line between theirs, and
 * its luma between theirs. The two are judged apart because JPEG stores chroma at half the
 * resolution, so along an edge it mixes while the luma does not.
 */
function isMix(colour: Vec, others: Vec[]): boolean {
  const [y, u, v] = toYcc(colour);
  const ends = others.map(toYcc);
  return ends.some(([ya, ua, va], i) =>
    ends.slice(i + 1).some(([yb, ub, vb]) => {
      if (y < Math.min(ya, yb) - MIX_TOLERANCE || y > Math.max(ya, yb) + MIX_TOLERANCE) return false;
      const du = ub - ua;
      const dv = vb - va;
      const along = Math.max(0, Math.min(1, ((u - ua) * du + (v - va) * dv) / (du * du + dv * dv || 1)));
      return Math.hypot(u - ua - along * du, v - va - along * dv) < MIX_TOLERANCE;
    })
  );
}

interface Candidate {
  hex: string;
  lab: Vec;
  weight: number;
}

const candidate = (colour: Vec, weight: number): Candidate => {
  const hex = toHex(...colour);
  return { hex, lab: rgbToLab(...parseHex(hex)), weight };
};

/**
 * Up to `k` of the candidates (heaviest first): the heaviest, then whichever adds the most by
 * its size and its distance from those already taken, so an accent wins over one more shade.
 * The result is ordered by the weight each one stands for, most dominant first.
 */
function choose(candidates: Candidate[], k: number): string[] {
  const chosen = candidates.slice(0, 1);
  const rest = candidates.slice(1);
  const gap = (c: Candidate) => Math.min(...chosen.map((o) => deltaE76(o.lab, c.lab)));
  while (chosen.length < k) {
    let best = -1;
    let bestScore = 0;
    rest.forEach((c, i) => {
      const d = gap(c);
      const score = d < MERGE_DELTA_E ? 0 : Math.sqrt(c.weight) * d;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best < 0) break;
    chosen.push(...rest.splice(best, 1));
  }
  const dominance = chosen.map((c) => c.weight);
  for (const c of rest) {
    const distances = chosen.map((o) => deltaE76(o.lab, c.lab));
    const d = Math.min(...distances);
    if (d <= ABSORB_DELTA_E) dominance[distances.indexOf(d)]! += c.weight;
  }
  return chosen
    .map((c, i) => ({ hex: c.hex, weight: dominance[i]! }))
    .sort((a, b) => b.weight - a.weight || (a.hex < b.hex ? -1 : 1))
    .map((c) => c.hex);
}

/**
 * Up to `k` dominant `#rrggbb` colours, most dominant first, each one a colour of the image.
 * K-means in L*a*b* over at most 64×64 pixels (alpha < 128 ignored) with more centres than `k`,
 * seeded so the same pixels always give the same palette. Centres closer than ΔE76 8 are merged,
 * clusters that are tiny or are only blends along edges are dropped, and `k` of the rest chosen.
 */
export function palette(img: RawImage, k = 5): string[] {
  if (k < 1) return [];
  // Nearest-pixel sampling (not averaging) so the palette holds colours that really are in the
  // image, not blends along edges.
  const scale = Math.min(1, SAMPLE / img.width, SAMPLE / img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const rgb: Vec[] = [];
  const cell: number[] = []; // grid position of every sampled pixel
  const grid = new Int32Array(w * h).fill(-1); // and the reverse
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const i = (sy * img.width + Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / w))) * 4;
      if (img.data[i + 3]! < 128) continue;
      grid[y * w + x] = rgb.length;
      cell.push(y * w + x);
      rgb.push([img.data[i]!, img.data[i + 1]!, img.data[i + 2]!]);
    }
  }
  if (rgb.length === 0) return [];
  const labs = rgb.map((c) => rgbToLab(...c));

  const segments = Math.min(Math.max(SEGMENTS, k), rgb.length);
  const assign = cluster(labs, segments);
  const buckets = Array.from({ length: segments }, () => ({ weight: 0, r: 0, g: 0, b: 0, members: [] as number[] }));
  for (let i = 0; i < rgb.length; i++) {
    const b = buckets[assign[i]!]!;
    b.weight++;
    b.r += rgb[i]![0];
    b.g += rgb[i]![1];
    b.b += rgb[i]![2];
    b.members.push(i);
  }
  const clusters = mergeClose(buckets.filter((b) => b.weight > 0));
  const label = new Int32Array(rgb.length);
  clusters.forEach((c, n) => {
    for (const i of c.members!) label[i] = n;
  });

  const min = rgb.length * TINY_SHARE;
  const supported = (c: Candidate) => {
    let near = 0;
    for (const p of labs) if (dist2(p, c.lab) <= SUPPORT_DELTA_E ** 2) near++;
    return near >= min;
  };
  const coloured = (b: Bucket) => ({ bucket: b, colour: coreColour(b.members!, rgb, labs, labOf(b)) });
  const covers = (members: number[], of: Int32Array) => coversArea(members, of, cell, grid, w);
  const large = rgb.length * SMALL_SHARE;
  const alone = clusters.filter((b) => b.weight >= large || (b.weight >= min && covers(b.members!, label)));
  const { areas, rest } = joinShades(clusters, alone, label, labs, large, covers);
  const sure = areas.map(coloured);
  const small = rest.filter((b) => b.weight >= min).map(coloured);
  // Two small shades of one colour are no edge, so neither makes the other a blend.
  const ends = ({ bucket, colour }: (typeof small)[number]) => {
    const lab = rgbToLab(...colour);
    const unlike = small.filter((o) => o.bucket !== bucket && deltaE76(rgbToLab(...o.colour), lab) > SHADE_DELTA_E);
    return [...sure, ...unlike].map((o) => o.colour);
  };
  const candidates = [...sure, ...small.filter((s) => !isMix(s.colour, ends(s)))]
    .map(({ bucket, colour }) => candidate(colour, bucket.weight))
    .filter(supported)
    .sort((a, b) => b.weight - a.weight || (a.hex < b.hex ? -1 : 1));
  // Noise can leave no cluster that qualifies; an image with opaque pixels still has a colour.
  if (candidates.length > 0) return choose(candidates, k);
  const { colour, bucket } = coloured(clusters[0]!);
  return [candidate(colour, bucket.weight).hex];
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
