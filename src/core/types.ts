// Domain types shared by every source, the pipeline, the library and the MCP server.
// Vocabulary: see CONTEXT.md.

/** Which source a ref came from. Open union so new adapters don't need a core change. */
export type SourceId = 'pinterest' | 'arena' | (string & {});

export type MediaFilter = 'any' | 'image' | 'video';

export interface RefVideo {
  /** A single-file rendition (MP4 or fragmented MP4) when one exists. */
  url: string;
  hls?: string;
  width?: number;
  height?: number;
  seconds?: number;
}

/** Where a ref was found inside its source: a Pinterest board, an Are.na channel. */
export interface RefCollection {
  name?: string;
  url: string;
}

/** One visual reference, normalised across sources. */
export interface Ref {
  source: SourceId;
  /**
   * Stable identity inside the source. A real id when the source gives one, otherwise a
   * hash of the image URL. Two refs with the same `source` + `key` are the same ref.
   */
  key: string;
  /** The source's own id, only when it can be looked up again (not Pinterest's e1_… ids). */
  id?: string;
  /** Public page of the ref on its source, when it has one. */
  pageUrl?: string;
  title?: string;
  description?: string;
  altText?: string;
  /** Largest image URL available. */
  imageUrl: string;
  width?: number;
  height?: number;
  /** The largest available image is under 500px wide. */
  lowRes?: boolean;
  /** `#rrggbb` as reported by the source. */
  dominantColor?: string;
  /** Up to 5 `#rrggbb` colours, most dominant first. Filled by the pipeline. */
  palette?: string[];
  video?: RefVideo;
  /** Where the image originally came from (the site the pin links to, for example). */
  sourceLink?: string;
  sourceDomain?: string;
  collection?: RefCollection;
  author?: string;
  saves?: number;
  /** YYYY-MM-DD */
  createdAt?: string;
  /** 64-bit difference hash of the thumbnail, 16 lowercase hex chars. Filled by the pipeline. */
  dhash?: string;
}

/** A page of refs plus an opaque cursor for the next page (absent at the end). */
export interface Page {
  refs: Ref[];
  next?: string;
  /** A later page failed, so this holds less than was asked for: good to use, not to cache. `next` goes on from there. */
  partial?: boolean;
}

export interface CollectionInfo {
  name?: string;
  url: string;
  description?: string;
  count?: number;
  owner?: string;
}

export interface CollectionPage extends Page {
  collection: CollectionInfo;
}

/** The identity of a ref across sources: two sources may use the same `key`. */
export const refId = (ref: Pick<Ref, 'source' | 'key'>): string => `${ref.source}\0${ref.key}`;

/** Options of a single network read. */
export interface ReadOptions {
  /** The caller's cancel. Once aborted, no further request starts and the call rejects with the signal's reason. */
  signal?: AbortSignal;
}

export interface PageOptions extends ReadOptions {
  /** How many refs to return. Sources may return fewer at the end of a feed. */
  limit?: number;
  /** `next` from a previous page of the same call. `limit` may differ from that page's. */
  cursor?: string;
  media?: MediaFilter;
  /**
   * Only refs that pass count towards `limit`. The others read on the way are returned too, in place,
   * so the caller can say why each was dropped. A source that ignores it just returns fewer that pass.
   */
  accepts?: (ref: Ref) => boolean;
}

/** A region of an image, as fractions of its size, measured from the top-left corner. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VisualSearchOptions extends PageOptions {
  /** Look for what this region looks like. Defaults to the whole image. */
  crop?: Crop;
}

/** Why a crop is not a region inside the image, or undefined when it is one. */
export function cropProblem(crop: Crop): string | undefined {
  const { x, y, w, h } = crop;
  if (![x, y, w, h].every((n) => Number.isFinite(n))) return 'crop x, y, w and h must be numbers';
  if (x < 0 || x >= 1 || y < 0 || y >= 1) return 'crop x and y are fractions of the image from 0 up to (not including) 1';
  if (w <= 0 || w > 1 || h <= 0 || h > 1) return 'crop w and h are fractions of the image above 0 up to 1';
  if (x + w > 1 + 1e-9 || y + h > 1 + 1e-9) return 'crop must stay inside the image: x + w and y + h can be 1 at most';
  return undefined;
}

/** What a source can do right now (may depend on whether it is logged in). */
export interface Capabilities {
  search: boolean;
  related: boolean;
  collection: boolean;
  get: boolean;
  visualSearch: boolean;
}

export type Capability = keyof Capabilities;

/** The outcome of one health check: one Capability, one small real request. */
export interface CapabilityHealth {
  capability: Capability;
  ok: boolean;
  /** The endpoint (resource) that answered, when the Source has one to name. */
  endpoint?: string;
  error?: string;
  /** Why the check did not run (for example it needs a login). */
  skipped?: string;
  /** The Source tried to repair a broken endpoint during this check. */
  hunted?: boolean;
  /** Set when that repair worked: the endpoint now in use. */
  recovered?: { resource: string };
  ms: number;
}

/** A Source's login as `health` reports it: where it comes from and when it ends, never the credential. */
export interface LoginState {
  loggedIn: boolean;
  /** 'default': the user config dir; 'env': an env var. */
  from?: 'default' | 'env';
  /** The cookie file's path, never its contents. */
  file?: string;
  /** The session cookie's expiry, YYYY-MM-DD, when the file carries one. */
  expires?: string;
  warning?: string;
}

export interface HealthReport {
  source: SourceId;
  login?: LoginState;
  checks: CapabilityHealth[];
}

/** Image sizes every source maps onto its own CDN renditions. */
export type ImageSize = 'thumb' | 'medium' | 'large' | 'original';

export interface FetchedImage {
  bytes: Uint8Array;
  /** e.g. image/jpeg */
  mimeType: string;
  /** The URL that actually answered (after size fallbacks). */
  url: string;
}

/** A video downloaded from a Source's CDN: one MP4 or fragmented MP4 file, never a playlist. */
export interface FetchedVideo {
  bytes: Uint8Array;
  /** e.g. video/mp4 */
  mimeType: string;
  /** The URL that actually answered. */
  url: string;
}

/** The network seam. Defaults to undici's fetch; tests pass a fake. */
export type Transport = (url: string, init?: RequestInit) => Promise<Response>;
