import type { Ref } from '../core/types.js';

/** 0 when the Source gives no save count. */
const savesWeight = (ref: Ref) => (ref.saves !== undefined && ref.saves > 0 ? Math.log10(ref.saves + 1) : 0);

/**
 * The Source's own order is its relevance order, so it is the base: `lowRes` refs go last, and among the
 * others only a known save count raises one. With no saves anywhere the order is the input's. Origin and
 * size do not count. Returns a new array.
 */
export function rank(refs: Ref[]): Ref[] {
  // Array.prototype.sort is stable: ties keep the input order.
  return [...refs].sort((a, b) => Number(a.lowRes ?? false) - Number(b.lowRes ?? false) || savesWeight(b) - savesWeight(a));
}
