// The read-only tools: search, look, related, visual_search, collection, get, palette. Nothing here writes to
// disk except the caches behind `ctx`. ADR 0001: only Refs and Sources, nothing Source-specific.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RefusedError } from '../../core/errors.js';
import { cropProblem, type CollectionInfo, type ImageSize, type PageOptions, type Ref } from '../../core/types.js';
import {
  applyFilters,
  decode,
  dedupe,
  mergePalettes,
  MAX_TILES,
  rank,
  renderSheet,
  type FilterOptions,
} from '../../pipeline/index.js';
import type { Source } from '../../sources/types.js';
import {
  cachedSearch,
  prepare,
  requireCapability,
  resolveRef,
  sourceFor,
  thumbnail,
  toolError,
  toolResult,
  type ServerContext,
} from '../context.js';

const text = z.string().trim();
const filtersShape = z
  .object({
    minWidth: z.number().int().positive().optional(),
    orientation: z.enum(['any', 'portrait', 'landscape', 'square']).optional(),
    excludeLowRes: z.boolean().optional(),
    media: z.enum(['any', 'image', 'video']).optional(),
    blockDomains: z.array(z.string().trim()).optional(),
  })
  .strict();
const refList = z.array(text.min(1)).min(1).max(MAX_TILES);

const CELL: Record<'thumb' | 'medium' | 'large', { cellWidth: number; cellHeight: number }> = {
  thumb: { cellWidth: 236, cellHeight: 314 },
  medium: { cellWidth: 360, cellHeight: 480 },
  large: { cellWidth: 520, cellHeight: 693 },
};

const HANDLE_INPUT = /^(#\d+|[a-z]:[0-9a-f]{4,16})$/;

interface ProcessOptions {
  filters?: FilterOptions;
  limit: number;
  rank: boolean;
  sheet: boolean;
}

/** Filters → thumbnails → Reposts → rank → limit → Handles → Sheet. Shared by the list tools. */
async function processRefs(
  ctx: ServerContext,
  refs: Ref[],
  opts: ProcessOptions
): Promise<{ body: { refs: unknown[]; dropped: { key: string; reason: string }[] }; sheet?: Uint8Array }> {
  const { kept, dropped } = applyFilters(refs, { ...ctx.config.filters, ...opts.filters });
  const out = dropped.map((d) => ({ key: d.ref.key, reason: d.reason }));

  const prepared = await prepare(ctx, kept);
  for (const f of prepared.failed) out.push({ key: f.ref.key, reason: f.reason });

  const { kept: unique, reposts } = dedupe(prepared.refs, { pixels: prepared.pixels });
  for (const r of reposts) out.push({ key: r.ref.key, reason: `repost of ${r.of}` });

  const ordered = opts.rank ? rank(unique) : unique;
  const numbered = ctx.handles.number(ordered.slice(0, opts.limit));

  let sheet: Uint8Array | undefined;
  if (opts.sheet && numbered.length > 0) {
    sheet = renderSheet(
      numbered.slice(0, MAX_TILES).map((n) => ({ image: prepared.pixels.get(n.ref.key)!, label: n.handle }))
    );
  }
  return {
    body: { refs: numbered.map((n) => ({ handle: n.handle, stable: n.stable, ...n.ref })), dropped: out },
    sheet,
  };
}

/** The Source and the string it should look up: a Handle → its Ref's own Source, else the first capable one. */
async function lookupTarget(
  ctx: ServerContext,
  input: string,
  cap: 'related' | 'get' | 'visualSearch'
): Promise<{ source: Source; arg: string }> {
  const resolved = ctx.handles.resolve(input);
  if (typeof resolved !== 'string') {
    return { source: sourceFor(ctx, resolved.source), arg: resolved.pageUrl ?? resolved.id ?? resolved.key };
  }
  return { source: firstWith(ctx, cap), arg: resolved };
}

/** First Source with the Capability; none → the first Source, so requireCapability names it. */
function firstWith(ctx: ServerContext, cap: 'related' | 'collection' | 'get' | 'visualSearch'): Source {
  const source =
    ctx.sources.find((s) => s.capabilities()[cap] && typeof s[cap] === 'function') ?? ctx.sources[0];
  if (!source) throw new RefusedError('No source is configured');
  return source;
}

function withSheet(result: { body: object; sheet?: Uint8Array }, extra: object = {}): CallToolResult {
  return toolResult({ ...result.body, ...extra }, result.sheet);
}

/** Runs a tool body and turns any throw into an `isError` result with the message only. */
function guard<A>(fn: (args: A) => Promise<CallToolResult>): (args: A) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await fn(args);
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
      const id = `${ref.source}\u0000${ref.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(ref);
    }
  }
  return out;
}

/** search, look, related, visual_search, collection, get, palette. */
export function registerReadTools(server: McpServer, ctx: ServerContext): void {
  const limitShape = z.number().int().min(1).max(100).optional();

  server.registerTool(
    'search',
    {
      description:
        'Search the sources for visual references. Filters, removes reposts, ranks and numbers the refs #1..#n; with sheet:true also returns one contact sheet image with the numbers drawn in. `query` takes up to 3 queries searched together. When the brief is not in English, also send an English version of the query: Pinterest\'s index is mostly English and ignores the language of the request, so a non-English query alone finds less.',
      inputSchema: {
        query: z.union([text.min(1), z.array(text.min(1)).min(1).max(3)]),
        sources: z.array(text.min(1)).min(1).optional(),
        limit: limitShape,
        cursor: text.min(1).optional(),
        filters: filtersShape.optional(),
        sheet: z.boolean().optional(),
      },
    },
    guard(async ({ query, sources, limit, cursor, filters, sheet }) => {
      const n = limit ?? ctx.config.search.limit;
      const chosen = sources
        ? sources.map((id) => sourceFor(ctx, id))
        : ctx.sources.filter((s) => s.capabilities().search);
      if (chosen.length === 0) throw new RefusedError('No source supports search');
      const media = filters?.media ?? ctx.config.filters.media;
      const page: PageOptions = { limit: n, ...(cursor ? { cursor } : {}), ...(media ? { media } : {}) };

      const queries = typeof query === 'string' ? [query] : query;
      if (queries.length > 1 && cursor) throw new RefusedError('`cursor` works with one query only');
      const pages = await Promise.all(chosen.flatMap((s) => queries.map((q) => cachedSearch(ctx, s, q, page))));
      // Several queries: each ranks on its own and they take turns, so one cannot crowd out another.
      const several = queries.length > 1;
      const refs = several ? interleave(pages.map((p) => rank(p.refs))) : pages.flatMap((p) => p.refs);
      const result = await processRefs(ctx, refs, { filters, limit: n, rank: !several, sheet: sheet ?? false });
      const next = pages.length === 1 ? pages[0]!.next : undefined;
      return withSheet(result, next ? { next } : {});
    })
  );

  server.registerTool(
    'look',
    {
      description:
        'Look closer at chosen refs: one contact sheet of their images at thumb, medium or large size, labelled with the handles you gave. Does not renumber.',
      inputSchema: { refs: refList, size: z.enum(['thumb', 'medium', 'large']).optional() },
    },
    guard(async ({ refs, size }) => {
      const s: ImageSize & keyof typeof CELL = size ?? 'medium';
      const tiles: { image: ReturnType<typeof decode>; label: string }[] = [];
      const shown: { input: string; stable: string }[] = [];
      const failed: { input: string; error: string }[] = [];
      let firstError: unknown;
      for (const input of refs) {
        try {
          const ref = await resolveRef(ctx, input);
          const image = await thumbnail(ctx, ref, s);
          const stable = ctx.handles.stableFor(ref);
          tiles.push({ image: decode(image.bytes, image.mimeType), label: HANDLE_INPUT.test(input) ? input : stable });
          shown.push({ input, stable });
        } catch (err) {
          firstError ??= err;
          failed.push({ input, error: err instanceof Error ? err.message : 'failed' });
        }
      }
      if (tiles.length === 0) throw firstError;
      return toolResult({ refs: shown, failed }, renderSheet(tiles, CELL[s]));
    })
  );

  server.registerTool(
    'related',
    {
      description: 'More refs like this one, in the source\'s own order. `ref` is a handle (#3, p:3f9a) or a page URL / id.',
      inputSchema: { ref: text.min(1), limit: limitShape, cursor: text.min(1).optional(), sheet: z.boolean().optional() },
    },
    guard(async ({ ref, limit, cursor, sheet }) => {
      const { source, arg } = await lookupTarget(ctx, ref, 'related');
      requireCapability(source, 'related');
      const n = limit ?? ctx.config.search.limit;
      const page = await source.related!(arg, { limit: n, ...(cursor ? { cursor } : {}) });
      const result = await processRefs(ctx, page.refs, { limit: n, rank: false, sheet: sheet ?? false });
      return withSheet(result, page.next ? { next: page.next } : {});
    })
  );

  const cropShape = z
    .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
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
        ref: text.min(1),
        crop: cropShape.optional(),
        limit: limitShape,
        cursor: text.min(1).optional(),
        sheet: z.boolean().optional(),
      },
    },
    guard(async ({ ref, crop, limit, cursor, sheet }) => {
      const { source, arg } = await lookupTarget(ctx, ref, 'visualSearch');
      // A default cookie file is read here, before the Capability is trusted.
      await source.prepare?.();
      requireCapability(source, 'visualSearch');
      const n = limit ?? ctx.config.search.limit;
      const page = await source.visualSearch!(arg, { limit: n, ...(crop ? { crop } : {}), ...(cursor ? { cursor } : {}) });
      const result = await processRefs(ctx, page.refs, { limit: n, rank: false, sheet: sheet ?? false });
      return withSheet(result, page.next ? { next: page.next } : {});
    })
  );

  server.registerTool(
    'collection',
    {
      description: 'The refs inside a collection (a Pinterest board, an Are.na channel) given its URL.',
      inputSchema: { url: text.min(1), limit: limitShape, cursor: text.min(1).optional(), sheet: z.boolean().optional() },
    },
    guard(async ({ url, limit, cursor, sheet }) => {
      const source = firstWith(ctx, 'collection');
      requireCapability(source, 'collection');
      const n = limit ?? ctx.config.search.limit;
      const page = await source.collection!(url, { limit: n, ...(cursor ? { cursor } : {}) });
      const result = await processRefs(ctx, page.refs, { limit: n, rank: false, sheet: sheet ?? false });
      const info: CollectionInfo = page.collection;
      return withSheet(result, { collection: info, ...(page.next ? { next: page.next } : {}) });
    })
  );

  server.registerTool(
    'get',
    {
      description: 'Full details of one ref from a handle (#3, p:3f9a) or a page URL / id. Does not renumber.',
      inputSchema: { ref: text.min(1) },
    },
    guard(async ({ ref }) => {
      const { source, arg } = await lookupTarget(ctx, ref, 'get');
      requireCapability(source, 'get');
      const full = await source.get!(arg);
      return toolResult({ stable: ctx.handles.stableFor(full), ...full });
    })
  );

  server.registerTool(
    'palette',
    {
      description: 'The colour palette (up to 5 hex colours) of each ref, plus one merged palette for the whole set.',
      inputSchema: { refs: refList },
    },
    guard(async ({ refs }) => {
      const resolved: { input: string; ref: Ref }[] = [];
      const failed: { input: string; error: string }[] = [];
      let firstError: unknown;
      for (const input of refs) {
        try {
          resolved.push({ input, ref: await resolveRef(ctx, input) });
        } catch (err) {
          firstError ??= err;
          failed.push({ input, error: err instanceof Error ? err.message : 'failed' });
        }
      }
      const prepared = await prepare(
        ctx,
        resolved.map((r) => r.ref)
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
