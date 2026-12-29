// The Are.na source: public channels and blocks through the v3 API (https://api.are.na/v3), with no token.
// The API allows 30 reads a minute without one and forbids bulk collection, so a call reads at most
// MAX_PAGES pages, and an answer is used again for as long as the API says it may be.
import { CapabilityError, RefusedError, SourceError } from '../../core/errors.js';
import { imageType } from '../../core/image-type.js';
import type {
  Capability,
  CapabilityHealth,
  CollectionPage,
  FetchedImage,
  HealthReport,
  ImageSize,
  PageOptions,
  ReadOptions,
  Ref,
  RefCollection,
  Transport,
} from '../../core/types.js';
import { asUrl, isObj, tidy } from '../parse.js';
import { createHttp, defaultTransport, waitText } from '../transport.js';
import type { Source } from '../types.js';
import { blockRef, type Channel, channelOf } from './blocks.js';
import { IMAGE_HOSTS, imageUrl, renditions } from './images.js';

export interface ArenaOptions {
  /** The network seam. Defaults to undici's fetch through the configured proxy. */
  transport?: Transport;
}

const SOURCE = 'arena';
const API = 'https://api.are.na/v3';
const PAGE_HOSTS = ['www.are.na', 'are.na'];
/** Are.na asks clients not to go by a library's default name. */
const USER_AGENT = 'visual-reference-mcp/1.0';

/** Blocks per page. Fixed, because a page number in a cursor means nothing with another page size. */
const PER_PAGE = 50;
/** Pages one call reads at most, a tenth of what a minute allows. */
const MAX_PAGES = 3;
const DEFAULT_LIMIT = 25;
/** `Cache-Control: max-age=300, public` on every answer without a token. */
const REUSE_MS = 5 * 60 * 1000;
const MAX_KEPT = 40;
const ANSWER_LIMIT = 16 * 1024 * 1024;
const IMAGE_LIMIT = 30 * 1024 * 1024;
/** The box each size is asked in, best first. The API gives these same boxes. */
const SIDES: Record<ImageSize, readonly number[]> = { thumb: [400, 800], medium: [800, 1200], large: [1800, 1200], original: [] };

/** What `health()` asks for: a channel and a block of the Are.na team. */
const HEALTH_CHANNEL = 'arena-influences';
const HEALTH_BLOCK = '9613792';
const HEALTH_LIMIT = 5;

const OFF: Partial<Record<Capability, string>> = {
  search: 'searching Are.na needs a token of a Premium account, which this Source does not take yet. To read a channel, pass its link to the collection tool',
  related: 'this Source has no "more like this". To see what a block sits next to, pass the link of a channel to the collection tool',
  visualSearch: 'Are.na has no search by image',
};

/** Where a channel's next Ref is: the channel's id, the page, and how many Refs of that page were given out. */
interface Cursor {
  c: number;
  p: number;
  s: number;
}

const encodeCursor = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(raw: string): Cursor {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    // refused below
  }
  const whole = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min;
  if (isObj(value) && whole(value.c, 0) && whole(value.p, 1) && whole(value.s, 0)) return { c: value.c, p: value.p, s: value.s };
  throw new RefusedError('Not a cursor from this source. Pass `next` back unchanged.');
}

/** Pages of the site at `/<user>/<tab>`, where a channel's link has its slug. */
const PROFILE_TABS = ['index', 'channels', 'blocks'];

const segmentsOf = (url: URL) => url.pathname.split('/').filter(Boolean);
const isPage = (url: URL) => PAGE_HOSTS.includes(url.hostname);

/** The slug of a channel: from its link (`are.na/<owner>/<slug>`), from `<owner>/<slug>`, or alone. */
function slugOf(input: string): string {
  const text = input.trim();
  const refuse = () => new RefusedError(`"${text}" is not a channel. Pass a link like https://www.are.na/<owner>/<channel>, or the channel's slug.`);
  const url = asUrl(text);
  if (url && !isPage(url)) throw refuse();
  const parts = url ? segmentsOf(url) : text.split('/');
  if (url && parts[0] === 'block') throw new RefusedError(`${text} is a block, not a channel. The get tool opens it.`);
  if (url && (parts[0] === 'search' || (parts.length === 2 && parts[0] !== 'channel' && PROFILE_TABS.includes(parts[1]!)))) throw refuse();
  // One part of a link is a profile; on its own it is a slug.
  const raw = parts.length === 1 && !url ? parts[0] : parts[1];
  let slug: string | undefined;
  try {
    slug = raw && decodeURIComponent(raw);
  } catch {
    // refused below
  }
  if (!slug || !/^[\p{L}\p{N}_-]+$/u.test(slug)) throw refuse();
  // Checked 2026-12-29: the site's firewall answers 403 to every channel asked for by number.
  if (/^\d+$/.test(slug)) throw new RefusedError(`Are.na does not open a channel by its number (${slug}). Pass the link the site shows for it.`);
  return slug;
}

/** The id of a block, from its link or alone. */
function blockIdOf(input: string): string {
  const text = input.trim();
  const isId = (v: string | undefined): v is string => v !== undefined && /^\d{1,15}$/.test(v);
  if (isId(text)) return text;
  const url = asUrl(text);
  const [kind, id] = url && isPage(url) ? segmentsOf(url) : [];
  if (kind === 'block' && isId(id)) return id;
  // A page of the site that is no block is said so; anything else may still be the address of an image.
  throw new RefusedError(`"${text}" is not an Are.na block. Pass a link like https://www.are.na/block/<id>, or its id.`, {
    final: url !== null && isPage(url),
  });
}

interface ChannelPage {
  refs: Ref[];
  more: boolean;
}

export function createArenaSource(opts: ArenaOptions = {}): Source {
  const http = createHttp(opts.transport ?? defaultTransport());
  const kept = new Map<string, { at: number; value: unknown }>();

  /** One read of the API. `what` is what a 404 names; `read` returns undefined for an answer of another shape. */
  async function ask<T>(path: string, what: string, read: (body: unknown) => T | undefined, { signal, fresh }: ReadOptions & { fresh?: boolean }): Promise<T> {
    signal?.throwIfAborted();
    const known = kept.get(path);
    if (known && !fresh && Date.now() - known.at < REUSE_MS) return known.value as T;

    const url = `${API}${path}`;
    const res = await http.send(url, { redirect: 'error', headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal }, 1);
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      throw new SourceError(SOURCE, refusal(res, what), res.status);
    }
    const bytes = await http.read(res, url, ANSWER_LIMIT, signal);
    let value: T | undefined;
    try {
      value = read(JSON.parse(Buffer.from(bytes).toString('utf8')));
    } catch {
      // not JSON
    }
    if (value === undefined) throw new SourceError(SOURCE, `Are.na answered in a shape this Source does not know (${path})`, res.status);
    kept.delete(path); // so the order of the map is the order of the answers
    kept.set(path, { at: Date.now(), value });
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
    return value;
  }

  function refusal(res: Response, what: string): string {
    // The API answers in JSON; a page is the firewall in front of it, which knows nothing of the channel.
    if (res.status === 403 && !/json/i.test(res.headers.get('content-type') ?? '')) return `Are.na's firewall blocked this request for the ${what} (HTTP 403). It may be blocking your network or proxy; try again later`;
    if (res.status === 401 || res.status === 403) return `The Are.na ${what} is not public, and this Source reads without an account (HTTP ${res.status})`;
    if (res.status === 404) return `Are.na has no ${what}, or it is not public (HTTP 404)`;
    if (res.status === 429) return `Are.na allows 30 reads a minute without an account, and refused this one (HTTP 429)${waitText(res, 'Are.na')}`;
    return `Are.na answered HTTP ${res.status} for the ${what}`;
  }

  const readChannel = (slug: string, o: ReadOptions & { fresh?: boolean }): Promise<Channel> =>
    ask(`/channels/${encodeURIComponent(slug)}`, `channel "${slug}"`, channelOf, o);

  function readPage(slug: string, page: number, collection: RefCollection, o: ReadOptions & { fresh?: boolean }): Promise<ChannelPage> {
    // The order of the site, spelled out so that a new default cannot change what a cursor means.
    const path = `/channels/${encodeURIComponent(slug)}/contents?per=${PER_PAGE}&page=${page}&sort=position_desc`;
    return ask(
      path,
      `channel "${slug}"`,
      (body) => {
        if (!isObj(body) || !Array.isArray(body.data) || !isObj(body.meta)) return undefined;
        const refs = new Map<string, Ref>();
        for (const block of body.data) {
          const ref = blockRef(block, collection);
          if (ref && !refs.has(ref.key)) refs.set(ref.key, ref);
        }
        return { refs: [...refs.values()], more: body.meta.has_more_pages === true };
      },
      o
    );
  }

  async function readCollection(input: string, o: PageOptions & { fresh?: boolean }): Promise<CollectionPage> {
    const slug = slugOf(input);
    const from = o.cursor ? decodeCursor(o.cursor) : undefined;
    const { id, info } = await readChannel(slug, o);
    if (from && from.c !== id) throw new RefusedError('This cursor is from another channel. Pass `next` back with the same channel.');

    const collection: RefCollection = info.name ? { name: info.name, url: info.url } : { url: info.url };
    const limit = o.limit ?? DEFAULT_LIMIT;
    const accepts = o.accepts ?? (() => true);
    const refs: Ref[] = [];
    let passed = 0;
    let at = { p: from?.p ?? 1, s: from?.s ?? 0 };
    let ended = false;
    let partial = false;
    for (let n = 0; n < MAX_PAGES && passed < limit && !ended; n++) {
      let page: ChannelPage;
      try {
        page = await readPage(slug, at.p, collection, o);
      } catch (err) {
        o.signal?.throwIfAborted();
        if (refs.length === 0) throw err;
        partial = true;
        break;
      }
      let { s } = at;
      while (s < page.refs.length && passed < limit) {
        const ref = page.refs[s++]!;
        refs.push(ref);
        if (accepts(ref)) passed++;
      }
      if (s < page.refs.length) at = { p: at.p, s };
      else if (page.more) at = { p: at.p + 1, s: 0 };
      else ended = true;
    }
    return { refs, collection: { ...info }, ...(partial ? { partial } : {}), ...(ended ? {} : { next: encodeCursor({ c: id, ...at }) }) };
  }

  /** The kind of a block with no image, so that `get` can say what it is. */
  const readBlock = (id: string, o: ReadOptions & { fresh?: boolean }): Promise<{ ref?: Ref; kind: string }> =>
    ask(
      `/blocks/${id}`,
      `block ${id}`,
      (body) => (isObj(body) && typeof body.id === 'number' ? { ref: blockRef(body), kind: tidy(body.type)?.toLowerCase() ?? 'unknown' } : undefined),
      o
    );

  async function getBlock(input: string, o: ReadOptions & { fresh?: boolean }): Promise<Ref> {
    const id = blockIdOf(input);
    const { ref, kind } = await readBlock(id, o);
    if (!ref) throw new RefusedError(`Are.na block ${id} has no image to show: it is of type "${kind}"`, { final: true });
    return ref;
  }

  async function check(capability: Capability, run: () => Promise<number>, signal?: AbortSignal): Promise<CapabilityHealth> {
    const start = Date.now();
    const done = (rest: Pick<CapabilityHealth, 'ok' | 'error'>) => ({ capability, ...rest, ms: Date.now() - start });
    try {
      return (await run()) > 0 ? done({ ok: true }) : done({ ok: false, error: 'answered with no refs' });
    } catch (err) {
      signal?.throwIfAborted();
      return done({ ok: false, error: err instanceof Error && err.message ? err.message : 'failed' });
    }
  }

  return {
    id: SOURCE,

    capabilities: () => ({ search: false, related: false, collection: true, get: true, visualSearch: false }),

    whyNot: (capability) => OFF[capability],

    owns(input) {
      const host = asUrl(input.trim())?.hostname;
      return host !== undefined && (host === 'are.na' || host.endsWith('.are.na') || IMAGE_HOSTS.includes(host));
    },

    async search() {
      throw new CapabilityError(SOURCE, 'search', OFF.search);
    },

    collection: (input, o = {}) => readCollection(input, o),

    get: (input, o = {}) => getBlock(input, o),

    async health({ signal }: ReadOptions = {}): Promise<HealthReport> {
      const o = { signal, fresh: true };
      const checks = [
        await check('collection', async () => (await readCollection(HEALTH_CHANNEL, { ...o, limit: HEALTH_LIMIT })).refs.length, signal),
        await check('get', async () => ((await getBlock(HEALTH_BLOCK, o)) ? 1 : 0), signal),
        { capability: 'search' as const, ok: false, skipped: OFF.search, ms: 0 },
      ];
      return { source: SOURCE, checks };
    },

    async fetchImage(input, size, { signal } = {}): Promise<FetchedImage> {
      const given = imageUrl(input);
      if (!given) throw new RefusedError(`"${input}" is not an Are.na image. Only https on ${IMAGE_HOSTS.join(' and ')} is allowed.`);
      let last: Response | undefined;
      for (const url of renditions(given, SIDES[size])) {
        // The resizer answers in WebP to a client that takes it; JPEG and PNG are what we decode (ADR 0003).
        const res = await http.send(url, { redirect: 'error', headers: { 'User-Agent': USER_AGENT, Accept: 'image/jpeg,image/png' }, signal }, 1);
        if (!res.ok) {
          void res.body?.cancel().catch(() => {});
          last = res;
          continue;
        }
        const bytes = await http.read(res, url, IMAGE_LIMIT, signal);
        // The label is that of the original: a WebP resized to JPEG still says image/webp.
        const label = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
        const mimeType = imageType(bytes) ?? label;
        if (!mimeType.startsWith('image/')) throw new RefusedError(`${given.href} answered with ${label || 'no content type'}, not an image`);
        return { bytes, mimeType, url };
      }
      throw new SourceError(SOURCE, `${given.href} answered HTTP ${last?.status}${last ? waitText(last, 'Are.na') : ''}`, last?.status);
    },
  };
}
