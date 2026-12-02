import type { MediaFilter, Ref } from '../core/types.js';

/** Shops and stock sites: their images are product mock-ups, not references. */
export const DEFAULT_BLOCKED_DOMAINS: readonly string[] = [
  'payhip.com',
  'etsy.com',
  'creativemarket.com',
  'envato.com',
  'gumroad.com',
  'templatemonster.com',
  'canva.com',
  'shutterstock.com',
  'istockphoto.com',
  'stock.adobe.com',
  'dreamstime.com',
  '123rf.com',
  'vecteezy.com',
  'freepik.com',
];

export type Orientation = 'any' | 'portrait' | 'landscape' | 'square';

export interface FilterOptions {
  /** Drop refs whose known width is below this. */
  minWidth?: number;
  orientation?: Orientation;
  /** Drop refs flagged `lowRes`. Default true. */
  excludeLowRes?: boolean;
  /** Default 'any'. A ref with `video` is a video, every other ref is an image. */
  media?: MediaFilter;
  /** Replaces the default list. */
  blockDomains?: readonly string[];
}

export interface Dropped {
  ref: Ref;
  /** Human-readable, e.g. `min-width: 300 < 500`, `low-res`, `blocked domain: etsy.com`. */
  reason: string;
}

/** Square means width/height within ±10% of 1; portrait and landscape are what's left either side. */
function orientationOf(width: number, height: number): Exclude<Orientation, 'any'> {
  const ratio = width / height;
  if (Math.abs(ratio - 1) <= 0.1 + 1e-9) return 'square';
  return ratio < 1 ? 'portrait' : 'landscape';
}

function hostOf(link: string | undefined): string | undefined {
  if (!link) return undefined;
  try {
    return new URL(link).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/** The first blocked domain that `host` is, or is a subdomain of. */
function blockedBy(host: string | undefined, blocked: readonly string[]): string | undefined {
  if (!host) return undefined;
  const h = host.toLowerCase();
  return blocked.find((d) => h === d || h.endsWith(`.${d}`));
}

/**
 * Applies the filters in this order, reporting the first that fails: blocked domain, media,
 * low-res, min width, orientation. Unknown width or height passes the size and orientation
 * filters. Order is preserved in both lists.
 */
export function applyFilters(refs: Ref[], opts: FilterOptions = {}): { kept: Ref[]; dropped: Dropped[] } {
  const { minWidth, orientation = 'any', excludeLowRes = true, media = 'any', blockDomains = DEFAULT_BLOCKED_DOMAINS } = opts;
  const blocked = blockDomains.map((d) => d.toLowerCase());
  const kept: Ref[] = [];
  const dropped: Dropped[] = [];

  for (const ref of refs) {
    const reason = reasonToDrop(ref);
    if (reason) dropped.push({ ref, reason });
    else kept.push(ref);
  }
  return { kept, dropped };

  function reasonToDrop(ref: Ref): string | undefined {
    const domain = blockedBy(ref.sourceDomain, blocked) ?? blockedBy(hostOf(ref.sourceLink), blocked);
    if (domain) return `blocked domain: ${domain}`;

    const kind = ref.video ? 'video' : 'image';
    if (media !== 'any' && kind !== media) return `media: ${kind}, wanted ${media}`;

    if (excludeLowRes && ref.lowRes) return 'low-res';

    if (minWidth !== undefined && ref.width !== undefined && ref.width < minWidth) {
      return `min-width: ${ref.width} < ${minWidth}`;
    }

    if (orientation !== 'any' && ref.width && ref.height) {
      const actual = orientationOf(ref.width, ref.height);
      if (actual !== orientation) return `orientation: ${actual} is not ${orientation}`;
    }
    return undefined;
  }
}
