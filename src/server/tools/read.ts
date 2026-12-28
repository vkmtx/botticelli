// The read-only tools: search, look, related, visual_search, collection, get, palette. Nothing here writes to
// disk except the caches behind `ctx`. ADR 0001: only Refs and Sources, nothing Source-specific.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RefusedError } from '../../core/errors.js';
import { type Capability, cropProblem, type CollectionInfo, type FetchedImage, type ImageSize, type Page, type PageOptions, type ReadOptions, type Ref, refId } from '../../core/types.js';
import {
  applyFilters,
  decode,
  dedupe,
  mergePalettes,
  MAX_TILES,
  rank,
  renderSheet,
  type FilterOptions,
  type RawImage,
} from '../../pipeline/index.js';
import type { Source } from '../../sources/types.js';
import {
  cachedSearch,
  ownerOf,
  prepare,
  READ_ONLY,
  requireCapability,
  resolveRef,
  sourceFor,
  thumbnail,
  toolError,
  toolResult,
  type ServerContext,
} from '../context.js';
import type { Numbered } from '../handles.js';
import { collectionDetails, details, link, summary } from '../summary.js';

const text = z.string().trim();
const filtersShape = z
  .object({
    minWidth: z.number().int().positive().optional().describe('Drop refs narrower than this, in pixels.'),
    orientation: z.enum(['any', 'portrait', 'landscape', 'square']).optional().describe('Keep only this shape.'),
    excludeLowRes: z.boolean().optional().describe('Drop refs under 500 px wide. Default true.'),
    media: z.enum(['any', 'image', 'video']).optional().describe('Keep images, videos or both (default any).'),
    blockDomains: z
      .array(z.string().trim())
      .optional()
      .describe('Source sites to drop. Replaces the default list of shops and stock sites; [] blocks none.'),
  })
  .strict();
const filtersParam = filtersShape.optional().describe('Overrides the configured filters, key by key, for this call.');
const refList = z.array(text.min(1)).min(1).max(MAX_TILES).describe('Handles (#3, p:3f9a), page or image URLs, or source ids.');
const sheetParam = z.boolean().optional().describe(`Also return one numbered contact sheet (first ${MAX_TILES} refs).`);

const CELL: Record<'thumb' | 'medium' | 'large', { cellWidth: number; cellHeight: number }> = {
  thumb: { cellWidth: 236, cellHeight: 314 },
  medium: { cellWidth: 360, cellHeight: 480 },
  large: { cellWidth: 520, cellHeight: 693 },
};
/** Up to this many refs, `look` shapes the cells to the images instead of using the portrait cell. */
const FEW = 4;
/** The longest side of those shaped cells; `large` is bounded only by the Sheet itself. */
const LONG_SIDE = { thumb: 314, medium: 480, large: 1568 } as const;

const HANDLE_INPUT = /^(#\d+|[a-z]:[0-9a-f]{4,16})$/;

/** One feed of a list tool: a query on a Source, a collection, the related refs of a pin. */
interface Feed {
  source: string;
  query?: string;
  read: (opts: PageOptions) => Promise<Page>;
}

interface FeedState {
  feed: Feed;
  refs: Ref[];
  next?: string;
  open: boolean;
  /** Set when its first page failed. */
  failure?: { err: unknown };
}

interface ListOptions extends ReadOptions {
  filters?: FilterOptions;
  limit: number;
  cursor?: string;
  sheet: boolean;
  /**
   * `source` keeps the feeds' own order, `rank` applies `rank()` to the whole set, and `turns` applies it
   * to each feed on its own and lets them take turns, so one cannot crowd out another.
   */
  order: 'source' | 'rank' | 'turns';
}

/** A feed that gave nothing while another one answered. */
interface Failure {
  source: string;
  query?: string;
  error: string;
}

interface Listing {
  body: { refs: object[]; dropped: { reason: string; count: number }[]; failed?: Failure[] };
  sheet?: Uint8Array;
  /** The cursor of the next page; only with a single feed. */
  next?: string;
}

/** Images `look` downloads at once, as many as `prepare` fetches. */
const MAX_DOWNLOADS = 6;

/** Extra requests per feed to replace Reposts and refs whose thumbnail failed. */
const MAX_REFILLS = 2;

/**
 * What the list tools share. Asks each feed for `limit` refs that pass the filters (the Source reads on
 * past the others), then filters → thumbnails → Reposts. Reposts and failed thumbnails are replaced by
 * asking for only as many as are missing: a refill never brings more than fits, so `next` never skips a
 * ref. One feed that fails does not take the others with it: it is reported in `failed`, and the call
 * fails only when every feed did. A feed that came back short has ended or used up its pages, so it is not asked again. Then
 * order → limit → Handles → Sheet; what the limit leaves out is counted in `dropped`. A cancelled call
 * stops at the next step, and renumbers nothing.
 */
async function listRefs(ctx: ServerContext, feeds: Feed[], opts: ListOptions): Promise<Listing> {
  const filters: FilterOptions = { ...ctx.config.filters, ...opts.filters };
  const accepts = (ref: Ref) => applyFilters([ref], filters).kept.length > 0;
  const states = feeds.map((feed): FeedState => ({ feed, refs: [], next: opts.cursor, open: true }));
  const pixels = new Map<string, RawImage>();
  const dropped: string[] = [];
  /** Every ref read so far, by id: the prepared ref, or null when it was dropped. */
  const judged = new Map<string, Ref | null>();
  let kept: Ref[] = [];
  let reposts: { ref: Ref; of: Ref }[] = [];

  for (let round = 0; round <= MAX_REFILLS; round++) {
    const ask = opts.limit - kept.length;
    const reading = states.filter((s) => s.open);
    if (ask <= 0 || reading.length === 0) break;
    const pages = await Promise.all(
      reading.map(async (state) => {
        try {
          const page = await state.feed.read({ limit: ask, accepts, signal: opts.signal, ...(state.next ? { cursor: state.next } : {}) });
          state.next = page.next;
          state.open = page.next !== undefined && page.refs.filter(accepts).length >= ask;
          return page.refs;
        } catch (err) {
          state.open = false; // keep what is already here; `next` still points at the page that failed
          if (round === 0) state.failure = { err };
          return [];
        }
      })
    );

    opts.signal?.throwIfAborted();
    if (states.every((s) => s.failure)) throw states[0]!.failure!.err;

    const fresh = new Map<string, Ref>();
    for (const ref of pages.flat()) if (!judged.has(refId(ref))) fresh.set(refId(ref), ref);
    const filtered = applyFilters([...fresh.values()], filters);
    const prepared = await prepare(ctx, filtered.kept, { signal: opts.signal });
    for (const d of [...filtered.dropped, ...prepared.failed]) {
      judged.set(refId(d.ref), null);
      dropped.push(d.reason);
    }
    for (const ref of prepared.refs) judged.set(refId(ref), ref);
    for (const [key, raw] of prepared.pixels) pixels.set(key, raw);
    reading.forEach((state, i) => {
      for (const ref of pages[i]!) {
        const ready = judged.get(refId(ref));
        if (ready && !state.refs.includes(ready)) state.refs.push(ready);
      }
    });

    const all = opts.order === 'turns' ? interleave(states.map((s) => rank(s.refs))) : interleave([states.flatMap((s) => s.refs)]);
    ({ kept, reposts } = dedupe(all, { pixels }));
  }

  const ordered = opts.order === 'rank' ? rank(kept) : kept;
  const numbered = ctx.handles.number(ordered.slice(0, opts.limit));
  const handleOf = new Map(numbered.map((n) => [refId(n.ref), n.handle]));
  for (const { of } of reposts) {
    const handle = handleOf.get(refId(of));
    dropped.push(handle ? `repost of ${handle}` : 'repost');
  }
  // Several feeds can pass more than `limit` between them.
  for (let cut = ordered.length - numbered.length; cut > 0; cut--) dropped.push('over the limit');

  let sheet: Uint8Array | undefined;
  if (opts.sheet && numbered.length > 0) {
    const tiles = numbered.slice(0, MAX_TILES).flatMap(({ ref, handle }) => {
      const image = pixels.get(refId(ref));
      return image ? [{ image, label: handle }] : [];
    });
    if (tiles.length > 0) sheet = renderSheet(tiles);
  }
  const next = states.length === 1 ? states[0]!.next : undefined;
  const failed = states.flatMap(({ feed: { source, query }, failure }) =>
    failure ? [{ source, ...(query ? { query } : {}), error: messageOf(failure.err) }] : []
  );
  const body = { refs: numbered.map(listed), dropped: countReasons(dropped), ...(failed.length > 0 ? { failed } : {}) };
  return { body, sheet, next };
}

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'failed');

const listed = ({ handle, stable, ref }: Numbered): object => ({ handle, stable, ...summary(ref) });

/** One ref `look` was asked for: what it resolved to and its image, or why not. */
interface Wanted {
  input: string;
  ref?: Ref;
  image?: FetchedImage;
  failure?: { err: unknown };
}

/** Fills in each image at `size`, at most 6 in flight, and starts none once `opts.signal` aborts. */
async function download(ctx: ServerContext, wanted: Wanted[], size: ImageSize, opts: ReadOptions): Promise<void> {
  const queue = wanted.filter((w) => w.ref);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < queue.length && !opts.signal?.aborted) {
      const item = queue[next++]!;
      try {
        item.image = await thumbnail(ctx, item.ref!, size, opts);
      } catch (err) {
        item.failure = { err };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_DOWNLOADS, queue.length) }, worker));
}

/** `{reason, count}` for each distinct reason, in the order they first came up. Widths under one minimum, and thumbnails that failed alike, are one reason. */
function countReasons(reasons: string[]): { reason: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const raw of reasons) {
    const reason = raw.replace(/^min-width: \d+ < (\d+)$/, 'min-width: under $1').replace(/^(thumbnail: .*?)https?:\/\/\S+/, '$1the image');
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => ({ reason, count }));
}

/**
 * The Source and the string it should look up: a Handle → its Ref's own Source, a URL → the Source that
 * owns it, else the first capable one. A Ref with neither id nor page cannot be looked up, only its
 * image seen, so it is refused here, before any request.
 */
async function lookupTarget(
  ctx: ServerContext,
  input: string,
  cap: 'related' | 'get' | 'visualSearch'
): Promise<{ source: Source; arg: string }> {
  const resolved = ctx.handles.resolve(input);
  if (typeof resolved !== 'string') {
    const source = sourceFor(ctx, resolved.source);
    const arg = resolved.pageUrl || resolved.id;
    if (!arg) {
      await source.prepare?.(); // whether it is logged in is settled here
      throw new RefusedError(noPage(input, source, resolved, cap));
    }
    return { source, arg };
  }
  return { source: ownerOf(ctx, resolved) ?? firstWith(ctx, cap), arg: resolved };
}

/** Says so with the Handle the agent sent (never the Ref's internal key) and what does work. */
function noPage(handle: string, source: Source, ref: Ref, cap: Capability): string {
  const collection = link(ref.collection?.url);
  // A Source that says nothing about its login may need it.
  const loggedOut = !source.whyNot || source.whyNot(cap) !== undefined;
  const how = loggedOut ? `Log in with the login tool (source "${source.id}") and search again` : 'Search again, or pass a page link';
  return [
    `${handle} has no page of its own to look up.`,
    source.login && `${how}: refs found logged in can be looked up.`,
    collection && `The collection it is in opens with the collection tool: ${collection}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** First Source with the Capability; none → the first Source, so requireCapability names it. */
function firstWith(ctx: ServerContext, cap: 'related' | 'collection' | 'get' | 'visualSearch'): Source {
  const source =
    ctx.sources.find((s) => s.capabilities()[cap] && typeof s[cap] === 'function') ?? ctx.sources[0];
  if (!source) throw new RefusedError('No source is configured');
  return source;
}

function listResult({ body, sheet, next }: Listing, extra: object = {}): CallToolResult {
  return toolResult({ ...body, ...extra, ...(next ? { next } : {}) }, sheet);
}

/**
 * Runs a tool body and turns any throw into an `isError` result with the message only. The body gets the
 * call's cancel (a client's cancel, its timeout or a closed transport) to hand to every read it makes.
 */
function guard<A>(fn: (args: A, read: ReadOptions) => Promise<CallToolResult>): (args: A, extra: ReadOptions) => Promise<CallToolResult> {
  return async (args, { signal }) => {
    try {
      return await fn(args, { signal });
    } catch (err) {
      return toolError(err);
    }
  };
}

/** The pages' refs taken in turn (first of each page, then second…), each Ref once. */
function interleave(lists: Ref[][]): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const ref = list[i];
      if (!ref) continue;
      const id = refId(ref);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(ref);
    }
  }
  return out;
}

/** search, look, related, visual_search, collection, get, palette. */
export function registerReadTools(server: McpServer, ctx: ServerContext): void {
  const limitShape = z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe(`Refs wanted. Default ${ctx.config.search.limit}.`);

  server.registerTool(
    'search',
    {
      description:
        'Search the sources for visual references. Filters, removes reposts and numbers the refs #1..#n in the source\'s own order (saved counts raise a ref, low-res ones go last), reading on until `limit` refs pass; with sheet:true also returns one contact sheet image with the numbers drawn in. `query` takes up to 3 queries searched together. When the brief is not in English, also send an English version of the query: Pinterest\'s index is mostly English and ignores the language of the request, so a non-English query alone finds less.',
      inputSchema: {
        query: z
          .union([text.min(1), z.array(text.min(1)).min(1).max(3)])
          .describe('Words to look for, or up to 3 queries searched together.'),
        sources: z.array(text.min(1)).min(1).optional().describe('Source ids. Default every Source that can search.'),
        limit: limitShape,
        cursor: text.min(1).optional().describe('`next` of an earlier result of the same query.'),
        filters: filtersParam,
        sheet: sheetParam,
      },
      annotations: READ_ONLY,
    },
    guard(async ({ query, sources, limit, cursor, filters, sheet }, { signal }) => {
      const n = limit ?? ctx.config.search.limit;
      const chosen = sources
        ? sources.map((id) => sourceFor(ctx, id))
        : ctx.sources.filter((s) => s.capabilities().search);
      if (chosen.length === 0) throw new RefusedError('No source supports search');
      const media = filters?.media ?? ctx.config.filters.media;
      const queries = typeof query === 'string' ? [query] : query;
      if (queries.length > 1 && cursor) throw new RefusedError('`cursor` works with one query only');
      if (chosen.length > 1 && cursor) throw new RefusedError('`cursor` works with one Source only: name it in `sources`');
      // Query by query, so that Sources alternate even when `limit` cuts the list short.
      const feeds = queries.flatMap((q) =>
        chosen.map(
          (s): Feed => ({
            source: s.id,
            query: q,
            read: (page) => cachedSearch(ctx, s, q, { ...page, ...(media ? { media } : {}) }, { ...ctx.config.filters, ...filters }),
          })
        )
      );
      // Save counts do not compare across Sources (only some give them), so those take turns too.
      const order = feeds.length > 1 ? 'turns' : 'rank';
      return listResult(await listRefs(ctx, feeds, { filters, limit: n, cursor, sheet: sheet ?? false, order, signal }));
    })
  );

  server.registerTool(
    'look',
    {
      description:
        'Look closer at chosen refs: one contact sheet of their images at thumb, medium or large size, labelled with the handles you gave. 1 to 4 refs keep their own shape, so ask for few at large to read type or UI. Does not renumber.',
      inputSchema: { refs: refList, size: z.enum(['thumb', 'medium', 'large']).optional().describe('Cell size of the sheet. Default medium.') },
      annotations: READ_ONLY,
    },
    guard(async ({ refs, size }, { signal }) => {
      const s: ImageSize & keyof typeof CELL = size ?? 'medium';
      const wanted: Wanted[] = [];
      // One lookup at a time: for a URL or an id it asks the Source itself, not only its CDN.
      for (const input of refs) {
        signal?.throwIfAborted();
        try {
          wanted.push({ input, ref: await resolveRef(ctx, input, { signal }) });
        } catch (err) {
          wanted.push({ input, failure: { err } });
        }
      }
      await download(ctx, wanted, s, { signal });
      signal?.throwIfAborted();

      const tiles: { image: RawImage; label: string }[] = [];
      const shown: { input: string; stable: string }[] = [];
      const failed: { input: string; error: string }[] = [];
      let firstError: unknown;
      // Decoded one at a time, to bound the memory taken on the way.
      for (const { input, ref, image, failure } of wanted) {
        try {
          if (failure) throw failure.err;
          const stable = ctx.handles.stableFor(ref!);
          tiles.push({ image: decode(image!.bytes, image!.mimeType), label: HANDLE_INPUT.test(input) ? input : stable });
          shown.push({ input, stable });
        } catch (err) {
          firstError ??= err;
          failed.push({ input, error: err instanceof Error ? err.message : 'failed' });
        }
      }
      if (tiles.length === 0) throw firstError;
      const cells = tiles.length <= FEW ? { cellWidth: LONG_SIDE[s], cellHeight: LONG_SIDE[s], shapeToContent: true } : CELL[s];
      return toolResult({ refs: shown, failed }, renderSheet(tiles, cells));
    })
  );

  server.registerTool(
    'related',
    {
      description: 'More refs like this one, in the source\'s own order. `ref` is a handle (#3, p:3f9a) or a page URL / id.',
      inputSchema: {
        ref: text.min(1).describe('A handle, page URL or id of a ref that has a page of its own.'),
        limit: limitShape,
        cursor: text.min(1).optional().describe('`next` of an earlier result of the same ref.'),
        filters: filtersParam,
        sheet: sheetParam,
      },
      annotations: READ_ONLY,
    },
    guard(async ({ ref, limit, cursor, filters, sheet }, { signal }) => {
      const { source, arg } = await lookupTarget(ctx, ref, 'related');
      requireCapability(source, 'related');
      const n = limit ?? ctx.config.search.limit;
      const feed: Feed = { source: source.id, read: (page) => source.related!(arg, page) };
      return listResult(await listRefs(ctx, [feed], { filters, limit: n, cursor, sheet: sheet ?? false, order: 'source', signal }));
    })
  );

  const cropShape = z
    .object({
      x: z.number().describe('Left edge, as a fraction of the width.'),
      y: z.number().describe('Top edge, as a fraction of the height.'),
      w: z.number().describe('Width, as a fraction of the width.'),
      h: z.number().describe('Height, as a fraction of the height.'),
    })
    .strict()
    .superRefine((c, issue) => {
      const problem = cropProblem(c);
      if (problem) issue.addIssue({ code: 'custom', message: problem });
    });

  server.registerTool(
    'visual_search',
    {
      description:
        'Refs that look like this one, or like a region of it. `ref` is a handle (#3, p:3f9a) or a pin URL / id. `crop` picks a region as fractions of the image (x, y, w, h from the top-left). Needs a Source that is logged in.',
      inputSchema: {
        ref: text.min(1).describe('A handle, page URL or id of a ref that has a page of its own.'),
        crop: cropShape.optional().describe('Region to match. Default the whole image.'),
        limit: limitShape,
        cursor: text.min(1).optional().describe('`next` of an earlier result of the same ref and crop.'),
        filters: filtersParam,
        sheet: sheetParam,
      },
      annotations: READ_ONLY,
    },
    guard(async ({ ref, crop, limit, cursor, filters, sheet }, { signal }) => {
      const { source, arg } = await lookupTarget(ctx, ref, 'visualSearch');
      // A default cookie file is read here, before the Capability is trusted.
      await source.prepare?.();
      requireCapability(source, 'visualSearch');
      const n = limit ?? ctx.config.search.limit;
      const feed: Feed = { source: source.id, read: (page) => source.visualSearch!(arg, { ...page, ...(crop ? { crop } : {}) }) };
      return listResult(await listRefs(ctx, [feed], { filters, limit: n, cursor, sheet: sheet ?? false, order: 'source', signal }));
    })
  );

  server.registerTool(
    'collection',
    {
      description: 'The refs inside a collection (a Pinterest board, an Are.na channel) given its URL.',
      inputSchema: {
        url: text.min(1).describe("The collection's page URL on its Source."),
        limit: limitShape,
        cursor: text.min(1).optional().describe('`next` of an earlier result of the same collection.'),
        filters: filtersParam,
        sheet: sheetParam,
      },
      annotations: READ_ONLY,
    },
    guard(async ({ url, limit, cursor, filters, sheet }, { signal }) => {
      const source = ownerOf(ctx, url) ?? firstWith(ctx, 'collection');
      requireCapability(source, 'collection');
      const n = limit ?? ctx.config.search.limit;
      let info: CollectionInfo | undefined;
      const feed: Feed = {
        source: source.id,
        read: async (page) => {
          const answer = await source.collection!(url, page);
          info ??= answer.collection;
          return answer;
        },
      };
      const listing = await listRefs(ctx, [feed], { filters, limit: n, cursor, sheet: sheet ?? false, order: 'source', signal });
      return listResult(listing, { collection: info && collectionDetails(info) });
    })
  );

  server.registerTool(
    'get',
    {
      description:
        'Every known field of one ref (description, image URL, links, collection) from a handle (#3, p:3f9a) or a page URL / id. The list tools show only the main ones. Does not renumber.',
      inputSchema: { ref: text.min(1).describe('A handle (#3, p:3f9a), page URL or source id.') },
      annotations: READ_ONLY,
    },
    guard(async ({ ref }, { signal }) => {
      const known = ctx.handles.resolve(ref);
      // A logged-out Pinterest result has no id to look up again: what the list call found is all there is.
      if (typeof known !== 'string' && !known.id && !known.pageUrl) {
        return toolResult({ stable: ctx.handles.stableFor(known), ...details(known) });
      }
      const { source, arg } = await lookupTarget(ctx, ref, 'get');
      requireCapability(source, 'get');
      const full = await source.get!(arg, { signal });
      return toolResult({ stable: ctx.handles.fromSource(full), ...details(full) });
    })
  );

  server.registerTool(
    'palette',
    {
      description: 'The colour palette (up to 5 hex colours) of each ref, plus one merged palette for the whole set.',
      inputSchema: { refs: refList },
      annotations: READ_ONLY,
    },
    guard(async ({ refs }, { signal }) => {
      const resolved: { input: string; ref: Ref }[] = [];
      const failed: { input: string; error: string }[] = [];
      let firstError: unknown;
      for (const input of refs) {
        signal?.throwIfAborted();
        try {
          resolved.push({ input, ref: await resolveRef(ctx, input, { signal }) });
        } catch (err) {
          firstError ??= err;
          failed.push({ input, error: err instanceof Error ? err.message : 'failed' });
        }
      }
      const prepared = await prepare(
        ctx,
        resolved.map((r) => r.ref),
        { signal }
      );
      const byId = new Map(prepared.refs.map((r) => [`${r.source}\0${r.key}`, r]));
      const out: { input: string; stable: string; palette: string[] }[] = [];
      for (const { input, ref } of resolved) {
        const done = byId.get(`${ref.source}\0${ref.key}`);
        if (done?.palette) out.push({ input, stable: ctx.handles.stableFor(ref), palette: done.palette });
        else {
          const why = prepared.failed.find((f) => f.ref.source === ref.source && f.ref.key === ref.key);
          failed.push({ input, error: why?.reason ?? 'no palette' });
        }
      }
      if (out.length === 0) {
        if (firstError) throw firstError;
        throw new RefusedError(failed[0]?.error ?? 'no palette');
      }
      return toolResult({ refs: out, set: mergePalettes(out.map((r) => r.palette)), failed });
    })
  );
}
