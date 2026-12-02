import type { Ref } from '../core/types.js';

/**
 * Score of a ref, higher is better:
 *   +2             a known origin (`sourceDomain` or `sourceLink`)
 *   -3             `lowRes`
 *   +log10(saves+1)
 *   +min(width, 1600) / 1600   (0 when the width is unknown)
 * A low-res ref therefore ranks under a bare one unless it is well saved.
 */
export function score(ref: Ref): number {
  let s = 0;
  if (ref.sourceDomain || ref.sourceLink) s += 2;
  if (ref.lowRes) s -= 3;
  if (ref.saves !== undefined && ref.saves > 0) s += Math.log10(ref.saves + 1);
  if (ref.width !== undefined && ref.width > 0) s += Math.min(ref.width, 1600) / 1600;
  return s;
}

/** Stable sort by `score`, best first; ties keep the input order. Returns a new array. */
export function rank(refs: Ref[]): Ref[] {
  return refs
    .map((ref, i) => ({ ref, i, s: score(ref) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((e) => e.ref);
}
