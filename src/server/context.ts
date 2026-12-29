// What every tool shares: the Sources, the config, the Library root, the disk cache and the
// Handle session, plus the helpers that put the cache in front of the Sources. ADR 0001: only
// Refs and Sources here, nothing Source-specific.
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { PNG } from 'pngjs';
import type { DiskCache } from '../cache/disk.js';
import { CapabilityError, RefusedError } from '../core/errors.js';
import { type Capability, type FetchedImage, type ImageSize, type Page, type PageOptions, type ReadOptions, type Ref, refId } from '../core/types.js';
import { assertInside } from '../library/paths.js';
import { findImage } from '../library/store.js';
import { decode, dhash, encodeJpeg, type FilterOptions, palette, type RawImage, resize } from '../pipeline/index.js';
import type { Source } from '../sources/types.js';
import type { FrameExtractor } from '../video/types.js';
import type { LoadedConfig } from './config.js';
import type { HandleSession } from './handles.js';

export interface ServerContext {
  sources: Source[];
  /** From loadConfig; `libraryOrigin` tells assertLibraryRoot who chose `root`. */
  config: LoadedConfig;
  root: string;
  cache: DiskCache;
  handles: HandleSession;
  /** Stills out of a local video file for `frames`. Defaults to ffmpeg (ADR 0005). */
  frames?: FrameExtractor;
}

export const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;
export const THUMB_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_IN_FLIGHT = 6;

/** Annotations of a tool that writes nothing of the user's (caches aside) and asks a live site. */
export const READ_ONLY = { readOnlyHint: true, openWorldHint: true };

/** The Source with this id; an unknown id is refused. */
export function sourceFor(ctx: ServerContext, id: string): Source {
  const source = ctx.sources.find((s) => s.id === id);
  if (!source) throw new RefusedError(`Unknown source ${JSON.stringify(id)}`);
  return source;
}

/** The Source whose own hosts this URL is on, if any. */
export function ownerOf(ctx: ServerContext, input: string): Source | undefined {
  return ctx.sources.find((s) => s.owns?.(input));
}

/** Throws CapabilityError, with the Source's reason if it has one, when the Capability is off or has no method. */
export function requireCapability(source: Source, cap: Capability): void {
  const method = (source as unknown as Record<string, unknown>)[cap];
  if (!source.capabilities()[cap] || typeof method !== 'function') {
    throw new CapabilityError(source.id, cap, source.whyNot?.(cap));
  }
}

/**
 * `source.search` behind the disk cache (ns `search`, 24 h). `filters` are what `opts.accepts` applies:
 * they decide how far the Source reads, so they are part of the key. `opts.signal` is not, and a search
 * it cancelled never starts, nor is its page kept: it may hold only part of the refs.
 */
export async function cachedSearch(
  ctx: ServerContext,
  source: Source,
  query: string,
  opts: PageOptions,
  filters: FilterOptions = {}
): Promise<Page> {
  // The Capabilities are in the key: what a Source finds can change with a login, and results
  // cached logged out must not be served after it. `prepare` settles them first (a refused login
  // throws here, cache or not), and the page is stored under the Capabilities it was found with.
  await source.prepare?.();
  const keyOf = () => JSON.stringify([source.id, source.capabilities(), query, opts.limit, opts.cursor ?? null, opts.media ?? 'any', filters]);
  const hit = await ctx.cache.getJson<Page>('search', keyOf());
  if (hit && Array.isArray(hit.refs)) return hit;
  requireCapability(source, 'search');
  opts.signal?.throwIfAborted();
  const page = await source.search(query, opts);
  opts.signal?.throwIfAborted();
  if (!page.partial) await ctx.cache.setJson('search', keyOf(), page, SEARCH_TTL_MS);
  return page;
}

function sniff(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return undefined;
}

/** How wide a saved image is made for each size, as wide as a Source's own renditions. */
const SAVED_WIDTH: Record<ImageSize, number> = { thumb: 236, medium: 474, large: 1200, original: Number.POSITIVE_INFINITY };

interface FromLibrary {
  /** Undefined for an image we do not decode: too big, too many scans, WebP, GIF. */
  raw?: RawImage;
  mimeType: string;
  palette?: string[];
}

/**
 * The Ref's image out of the Library, scaled down, and its stored palette; undefined when it is not saved. It never
 * goes into the cache: that is shared by every project, and a Library belongs to one (ADR 0007).
 */
async function fromLibrary(ctx: ServerContext, ref: Ref, size: ImageSize): Promise<FromLibrary | undefined> {
  let found: FromLibrary | undefined;
  try {
    await assertLibraryRoot(ctx);
    const saved = await findImage(ctx.root, ref);
    if (!saved) return undefined;
    const { bytes, mimeType } = saved.image;
    found = { mimeType, palette: colours(saved.sidecar.palette) };
    const raw = decode(bytes, mimeType);
    const scale = Math.min(1, SAVED_WIDTH[size] / raw.width);
    found.raw = resize(raw, Math.max(1, Math.round(raw.width * scale)), Math.max(1, Math.round(raw.height * scale)));
  } catch {
    // What was found up to here still counts.
  }
  return found;
}

/** The palette of a Sidecar, which can say anything. */
function colours(value: unknown): string[] | undefined {
  const ok = Array.isArray(value) && value.length > 0 && value.length <= 5 && value.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c));
  return ok ? value : undefined;
}

/** PNG stays PNG, for its transparency. */
function encode(raw: RawImage, mimeType: string): { bytes: Uint8Array; mimeType: string } {
  if (mimeType !== 'image/png') return { bytes: encodeJpeg(raw, 90), mimeType: 'image/jpeg' };
  const png = new PNG({ width: raw.width, height: raw.height });
  png.data = Buffer.from(raw.data);
  return { bytes: new Uint8Array(PNG.sync.write(png)), mimeType };
}

/**
 * The Ref's image at `size`: from the disk cache, else from its Source, else from the Library when it is saved
 * there. The saved file is an original, which is slow to decode here, so it only stands in for a fetch that failed.
 */
export async function thumbnail(ctx: ServerContext, ref: Ref, size: ImageSize, opts: ReadOptions = {}): Promise<FetchedImage> {
  sourceFor(ctx, ref.source); // an unknown Source is refused, saved or not
  try {
    return await fetchThumbnail(ctx, ref, size, opts);
  } catch (err) {
    const saved = opts.signal?.aborted ? undefined : await fromLibrary(ctx, ref, size);
    if (!saved?.raw) throw err;
    return { ...encode(saved.raw, saved.mimeType), url: ref.imageUrl };
  }
}

const cacheKey = (ref: Ref) => `${ref.source}|${ref.imageUrl}`;

async function cachedImage(ctx: ServerContext, ref: Ref, size: ImageSize): Promise<FetchedImage | undefined> {
  const bytes = await ctx.cache.getBytes(`thumb-${size}`, cacheKey(ref));
  const mimeType = bytes && sniff(bytes);
  return bytes && mimeType ? { bytes, mimeType, url: ref.imageUrl } : undefined;
}

/**
 * The Ref's image at `size`, behind the disk cache (ns `thumb-<size>`, 7 d). Always fetched
 * through the Ref's own Source, whose `fetchImage` refuses any non-CDN host.
 */
async function fetchThumbnail(ctx: ServerContext, ref: Ref, size: ImageSize, opts: ReadOptions = {}): Promise<FetchedImage> {
  const source = sourceFor(ctx, ref.source);
  const hit = await cachedImage(ctx, ref, size);
  if (hit) return hit;
  opts.signal?.throwIfAborted();
  const image = await source.fetchImage(ref.imageUrl, size, opts);
  await ctx.cache.setBytes(`thumb-${size}`, cacheKey(ref), image.bytes, THUMB_TTL_MS);
  // The bytes decide, as on a hit: a CDN can label a JPEG `image/png`.
  return { ...image, mimeType: sniff(image.bytes) ?? image.mimeType };
}

export interface Prepared {
  /**
   * Refs whose thumbnail decoded, in input order, with `dhash` and `palette` filled. When the thumbnail cannot be
   * had, a Ref that came with a palette (from its Sidecar, or an earlier list) keeps it, and a saved one gets the
   * palette of its Sidecar.
   */
  refs: Ref[];
  /** Decoded thumbnails keyed by `refId`; none for a Ref that only has its palette. */
  pixels: Map<string, RawImage>;
  failed: { ref: Ref; reason: string }[];
}

/** Thumbnails, dhash and palette for each Ref, at most 6 fetches in flight. Rejects once `opts.signal` aborts. */
export async function prepare(ctx: ServerContext, refs: Ref[], opts: ReadOptions = {}): Promise<Prepared> {
  const results: Array<{ ref: Ref; raw?: RawImage } | { ref: Ref; reason: string }> = new Array(refs.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < refs.length && !opts.signal?.aborted) {
      const i = next++;
      const ref = refs[i]!;
      try {
        const image = await fetchThumbnail(ctx, ref, 'thumb', opts);
        const raw = decode(image.bytes, image.mimeType);
        results[i] = { ref: { ...ref, dhash: dhash(raw), palette: palette(raw) }, raw };
      } catch (err) {
        if (opts.signal?.aborted) break;
        if (ref.palette?.length) {
          results[i] = { ref };
          continue;
        }
        const saved = await fromLibrary(ctx, ref, 'thumb');
        if (saved?.raw) {
          results[i] = { ref: { ...ref, dhash: dhash(saved.raw), palette: saved.palette ?? palette(saved.raw) }, raw: saved.raw };
          continue;
        }
        if (saved?.palette) {
          results[i] = { ref: { ...ref, palette: saved.palette } };
          continue;
        }
        results[i] = { ref, reason: `thumbnail: ${err instanceof Error ? err.message : 'failed'}` };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_IN_FLIGHT, refs.length) }, worker));
  opts.signal?.throwIfAborted();

  const out: Prepared = { refs: [], pixels: new Map(), failed: [] };
  for (const r of results) {
    if (!('reason' in r)) {
      out.refs.push(r.ref);
      if (r.raw) out.pixels.set(refId(r.ref), r.raw);
    } else {
      out.failed.push(r);
    }
  }
  return out;
}

/** An http(s) URL may stand for an image: its Source's `fetchImage` decides whether the host is allowed. */
function isHttpUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Agent input → Ref. A Handle comes from the session (unknown → RefusedError). Any other string
 * goes to `get` of the Source that owns the URL, else of the first Source with the `get` Capability. When that Source refuses it and the
 * string is an http(s) URL, it becomes an image Ref of that Source, so its `fetchImage` decides later
 * whether the host is allowed. A refusal the Source marks `final` (a board URL passed to `get`) and a
 * refusal of a non-URL are rethrown with their own reason. The Ref is registered in the session, so
 * `ctx.handles.stableFor(ref)` names it.
 */
export async function resolveRef(ctx: ServerContext, input: string, opts: ReadOptions = {}): Promise<Ref> {
  const resolved = ctx.handles.resolve(input);
  if (typeof resolved !== 'string') return resolved;

  const canGet = (s: Source) => s.capabilities().get && typeof s.get === 'function';
  const owner = ownerOf(ctx, resolved) ?? ctx.sources.find(canGet) ?? ctx.sources[0];
  if (!owner) throw new RefusedError('No source is configured');

  let ref: Ref | undefined;
  if (canGet(owner)) {
    opts.signal?.throwIfAborted();
    try {
      ref = await owner.get!(resolved, opts);
    } catch (err) {
      if (!(err instanceof RefusedError) || err.final || !isHttpUrl(resolved)) throw err;
    }
  }
  ref ??= {
    source: owner.id,
    key: createHash('sha256').update(resolved).digest('hex').slice(0, 16),
    imageUrl: resolved,
  };
  ctx.handles.fromSource(ref);
  return ref;
}

/**
 * Refuses a Library root a cloned project could have chosen, before save or moodboard writes.
 * Only BOTTICELLI_LIBRARY (set by whoever launches the server) may point anywhere. A `library` from
 * botticelli.config.json, like the default `refs`, must stay inside the working directory both
 * lexically and after resolving symlinks (of the root, or of its nearest existing folder). The
 * default `refs` may not be a symlink at all. A config with no recorded origin (built by hand) is
 * treated as from the file, against `process.cwd()`.
 */
export async function assertLibraryRoot(ctx: ServerContext): Promise<void> {
  const origin = ctx.config.libraryOrigin;
  const source = origin?.source ?? (ctx.config.library === undefined ? 'default' : 'file');
  if (source === 'env') return;
  const howTo = 'Set BOTTICELLI_LIBRARY to use a folder outside the project on purpose';
  if (source === 'default') {
    const stat = await lstat(ctx.root).catch(() => undefined);
    if (stat?.isSymbolicLink()) {
      throw new RefusedError(`Path ${ctx.root} is outside the library: the default Library folder is a symlink. ${howTo}`);
    }
  }
  const cwd = origin?.cwd ?? (source === 'default' ? path.dirname(ctx.root) : process.cwd());
  try {
    assertInside(cwd, ctx.root);
  } catch (err) {
    if (!(err instanceof RefusedError)) throw err;
    throw new RefusedError(
      `Path ${ctx.root} is outside the project folder (${cwd}): a "library" in botticelli.config.json ` +
        `must stay inside the folder the server runs in, symlinks included. ${howTo}`
    );
  }
}

/** JSON as text content, on one line (an agent pays for the indentation), then the optional image (a Sheet) as base64 image content. */
export function toolResult(json: unknown, image?: Uint8Array): CallToolResult {
  const content: CallToolResult['content'] = [{ type: 'text', text: JSON.stringify(json) }];
  if (image) {
    content.push({
      type: 'image',
      data: Buffer.from(image).toString('base64'),
      mimeType: sniff(image) ?? 'image/jpeg',
    });
  }
  return { content };
}

/** `isError` with the message only: never the stack, `cause` or headers (they can hold a cookie). */
export function toolError(err: unknown): CallToolResult & { isError: true } {
  const text = err instanceof Error && err.message ? err.message : 'Unexpected error';
  return { isError: true, content: [{ type: 'text', text }] };
}
