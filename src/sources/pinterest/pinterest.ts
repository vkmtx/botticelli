// Pinterest as a Source, built on the JSON "resource" endpoints the pinterest.com web app
// uses. Works without login and without a browser. Logged-out search results carry obfuscated
// pin ids ("e1_..."), so `get` and `related` need a real pin link or numeric id (ADR 0002).
import {
  CapabilityError,
  NetworkError,
  RefusedError,
  SourceError,
} from '../../core/errors.js';
import type {
  Capabilities,
  Capability,
  CollectionPage,
  FetchedImage,
  ImageSize,
  MediaFilter,
  Page,
  PageOptions,
  Ref,
  Transport,
} from '../../core/types.js';
import type { Source } from '../types.js';
import { BASE, clean, extractRefs, normalizePin, type Extracted } from './extract.js';
import { createRegistry, type Candidate } from './registry.js';
import { createSession } from './session.js';
import { createHttp, defaultTransport, proxyFromEnv, timeoutFromEnv } from './transport.js';

export interface PinterestOptions {
  /** The network seam. Defaults to undici's fetch (through BOTTICELLI_PROXY / HTTPS_PROXY…). */
  transport?: Transport;
  /** Where learned endpoints are stored. Defaults to BOTTICELLI_ENDPOINTS_FILE or ~/.config/botticelli/endpoints.json. */
  registryFile?: string;
  /** Accept-Language for every request. */
  locale?: string;
}

export interface FetchedVideo {
  bytes: Uint8Array;
  mimeType: string;
  /** The URL that actually answered. */
  url: string;
}

/** The Pinterest source plus what the generic `Source` does not cover. */
export interface PinterestSource extends Source {
  /** Download an MP4 / fragmented MP4 from `*.pinimg.com` (200 MB cap). */
  fetchVideo(url: string): Promise<FetchedVideo>;
}

const MAX_PAGES = 12;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const PIN_PATH = /\/pin\/(?:[^/]*--)?\d+/;
const SOURCE = 'pinterest';
/** pinterest.com, br.pinterest.com, pinterest.fr, pinterest.co.uk, pinterest.com.mx … and nothing else. */
const PINTEREST_HOST = /^(?:[a-z0-9-]+\.)?pinterest\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/i;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const fill = (v: unknown, vars: Record<string, unknown>): any =>
  typeof v === 'string'
    ? v.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
    : Array.isArray(v)
      ? v.map((x) => fill(x, vars))
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)]))
        : v;

const MEDIA: Record<MediaFilter, (ref: Ref) => boolean> = {
  any: () => true,
  video: (ref) => Boolean(ref.video),
  image: (ref) => !ref.video,
};

// ---------- image urls ----------

function assertPinimg(u: string): URL {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new RefusedError(`Invalid image URL: ${u}`);
  }
  if (url.protocol !== 'https:' || !/(^|\.)pinimg\.com$/.test(url.hostname)) {
    throw new RefusedError(`Only https://*.pinimg.com image URLs are allowed: ${u}`);
  }
  return url;
}

// i.pinimg.com/<size>/aa/bb/cc/hash.jpg: swap the size segment. Resized renditions are
// always JPEG, even when the original is a PNG or GIF, so the extension changes with them.
function resizeUrl(u: string, size: string): string {
  const swapped = u.replace(/(pinimg\.com\/)(originals|\d+x\d*(?:_RS)?)\//, `$1${size}/`);
  return size === 'originals' ? swapped : swapped.replace(/\.(png|gif|webp)$/i, '.jpg');
}

/** Each size, then every larger rendition. */
const RENDITIONS: Record<ImageSize, string[]> = {
  thumb: ['236x', '474x', '736x', 'originals'],
  medium: ['474x', '736x', 'originals'],
  large: ['736x', 'originals'],
  original: ['originals'],
};

const mimeOf = (res: Response) => (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();

async function readCapped(res: Response, max: number, what: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > max) {
    await res.body?.cancel();
    throw new RefusedError(`${what} is larger than ${max / 1024 / 1024} MB`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > max) throw new RefusedError(`${what} is larger than ${max / 1024 / 1024} MB`);
  return bytes;
}

// ---------- inputs ----------

function parseBoard(input: string) {
  let s = input.trim();
  if (/^https?:\/\//.test(s) || /pinterest\./.test(s)) {
    try {
      s = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).pathname;
    } catch {
      throw new RefusedError(`Expected a board URL like pinterest.com/<user>/<board>/, got: ${input}`);
    }
  }
  const parts = s.split('/').filter(Boolean);
  if (parts.length < 2) throw new RefusedError(`Expected a board URL like pinterest.com/<user>/<board>/, got: ${input}`);
  let username: string;
  let slug: string;
  try {
    username = decodeURIComponent(parts[0]!);
    slug = decodeURIComponent(parts[1]!);
  } catch {
    throw new RefusedError(`Expected a board URL like pinterest.com/<user>/<board>/, got: ${input}`);
  }
  return { username, slug, path: `/${parts[0]}/${parts[1]}/` };
}

// ---------- cursor ----------

/** Where the next call starts: the bookmark that fetches a page, and how many of its refs are done. */
interface Cursor {
  bm?: string;
  skip: number;
}

const encodeCursor = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(cursor: string | undefined): Cursor {
  if (!cursor) return { skip: 0 };
  const refuse = () => new RefusedError(`Not a cursor from this source: ${cursor.slice(0, 40)}`);
  let c: unknown;
  try {
    c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw refuse();
  }
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw refuse();
  const { bm, skip } = c as Record<string, unknown>;
  if (!Number.isInteger(skip) || (skip as number) < 0) throw refuse();
  if (bm !== undefined && (typeof bm !== 'string' || !bm)) throw refuse();
  return bm === undefined ? { skip: skip as number } : { bm, skip: skip as number };
}

export function createPinterestSource(opts: PinterestOptions = {}): PinterestSource {
  const transport = opts.transport ?? defaultTransport();
  const http = createHttp({
    transport,
    locale: opts.locale ?? 'en-US',
    timeoutMs: timeoutFromEnv(),
    proxyHint: !proxyFromEnv(),
  });
  const registry = createRegistry(opts.registryFile ? { file: opts.registryFile } : {});
  const session = createSession();

  // ---------- resources ----------

  async function resource(name: string, options: unknown, sourceUrl: string, handler: string) {
    const qs = new URLSearchParams({
      source_url: sourceUrl,
      data: JSON.stringify({ options, context: {} }),
      _: String(Date.now()),
    });
    const res = await http.request(`${BASE}/resource/${name}/get/?${qs}`, {
      headers: {
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
        'X-Pinterest-AppState': 'active',
        'X-Pinterest-PWS-Handler': handler,
        ...session.headers(),
      },
    });
    session.remember(res);
    let body: any;
    try {
      body = await res.json();
    } catch (err) {
      // A body that stalled or was cut is the network's fault, not a reason to try another endpoint.
      if (err instanceof NetworkError) throw err;
      throw new SourceError(SOURCE, `${name}: non-JSON response (HTTP ${res.status})`, res.status);
    }
    const r = body?.resource_response;
    if (!res.ok || r?.error) {
      const msg = r?.error?.message || r?.message || `HTTP ${res.status}`;
      throw new SourceError(SOURCE, `${name}: ${msg}`, r?.error?.http_status || res.status);
    }
    return { data: r?.data as any, bookmark: r?.bookmark as string | undefined };
  }

  // Calls a capability, walking its candidates until one answers. A candidate that succeeds
  // after an earlier one failed is promoted so later calls go straight to it. Failover only
  // happens on a first page of a call without cursor: a bookmark belongs to the resource that
  // issued it, and a cursor with no bookmark ({skip: N}) counts refs of the first candidate's
  // page, so with either only the first candidate is tried (`pinned`). A network failure is not an endpoint problem
  // and ends the call at once.
  async function call(capability: string, vars: Record<string, unknown>, bookmark?: string, pinned = false) {
    const all = registry.candidates(capability);
    if (!all.length) throw new SourceError(SOURCE, `No endpoint configured for ${capability}`);
    const candidates: Candidate[] = bookmark || pinned ? all.slice(0, 1) : all;
    const failures: string[] = [];
    let status: number | undefined;
    for (const c of candidates) {
      const options = fill(c.options, vars);
      if (bookmark) options.bookmarks = [bookmark];
      try {
        const out = await resource(c.resource, options, fill(c.sourceUrl, vars), c.handler);
        if (failures.length) registry.promote(capability, c);
        return out;
      } catch (err) {
        if (err instanceof NetworkError || !(err instanceof SourceError)) throw err;
        failures.push(err.message);
        status = err.status;
      }
    }
    const where = bookmark || pinned ? 'the endpoint that issued the cursor' : 'every known endpoint';
    throw new SourceError(SOURCE, `Pinterest ${capability} failed on ${where}: ${failures.join('; ')}`, status);
  }

  async function feed(capability: string, vars: Record<string, unknown>, bookmark?: string, pinned = false) {
    const { data, bookmark: next } = await call(capability, vars, bookmark, pinned);
    return { extracted: extractRefs(data), bookmark: next };
  }

  // ---------- paging ----------

  // Paginates a resource until `limit` refs are collected or the feed ends.
  //
  // The public cursor says where the next call starts: the bookmark that fetches a page and
  // how many of that page's refs were already returned, so a page is never cut short and
  // lost. Pinterest now and then ignores the bookmark and replays page one marked "-end-";
  // a page that adds nothing new, or (on a call without cursor) an early "-end-" when
  // `expected` says more exist, is retried before giving up. The loop ends on the page's
  // raw item count, not on how many refs survived extraction: a page of only ads still has
  // a next page.
  async function paged(
    fetchPage: (bookmark: string | undefined, pinned: boolean) => Promise<{ extracted: Extracted; bookmark?: string }>,
    limit: number,
    cursor: string | undefined,
    expected: number,
    media: MediaFilter
  ): Promise<Page> {
    const keep = MEDIA[media] ?? MEDIA.any;
    const start = decodeCursor(cursor);
    const out: Ref[] = [];
    const seen = new Set<string>();
    let bm = start.bm;
    let skip = start.skip;
    let next: Cursor | undefined = cursor ? start : undefined;
    let retries = 0;
    for (let page = 0; page < MAX_PAGES && out.length < limit; ) {
      const { extracted, bookmark } = await fetchPage(bm, cursor !== undefined);
      const refs = extracted.refs;
      let i = Math.min(skip, refs.length);
      let fresh = 0;
      for (; i < refs.length && out.length < limit; i++) {
        const ref = refs[i]!;
        if (seen.has(ref.imageUrl)) continue;
        seen.add(ref.imageUrl);
        fresh++;
        if (keep(ref)) out.push(ref);
      }
      const more = bookmark && bookmark !== '-end-' ? bookmark : undefined;
      const progress = fresh > 0 || (refs.length === 0 && extracted.raw > 0);
      const endedEarly = !cursor && media === 'any' && !more && out.length < Math.min(limit, expected * 0.9);
      if (((bm && !progress) || endedEarly) && retries < 3) {
        retries++;
        // A degraded session keeps serving the same short feed; start a fresh one.
        if (!bm) session.clear();
        await sleep(300 * retries);
        continue;
      }
      retries = 0;
      page++;
      if (i < refs.length) {
        next = { bm, skip: i };
        break;
      }
      next = more && extracted.raw ? { bm: more, skip: 0 } : undefined;
      if (!next) break;
      bm = more;
      skip = 0;
    }
    return next ? { refs: out, next: encodeCursor(next) } : { refs: out };
  }

  // ---------- ref input ----------

  // Accepts a numeric id, a pinterest.*/pin/<id> URL (any regional domain) or a pin.it short link.
  async function resolvePinId(input: string, capability: Capability): Promise<string> {
    const s = String(input).trim();
    if (/^\d+$/.test(s)) return s;
    if (/^e1_/.test(s)) {
      throw new CapabilityError(
        SOURCE,
        capability,
        'this is an anonymous search-result id, which Pinterest does not let logged-out clients look up. ' +
          'Everything it has is already in the search result; for details or related pins use a real pin link (pinterest.com/pin/<number>/)'
      );
    }
    let url: URL;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    } catch {
      throw new RefusedError(`Not a pin id or pin URL: ${s}`);
    }
    // A short link is followed by hand, one hop at a time: pin.it, then Pinterest's own
    // url_shortener redirect, then the pin page. Every hop must stay on https and on pin.it
    // or a real Pinterest host, and at most MAX_REDIRECTS requests are made.
    if (url.hostname === 'pin.it') {
      const isPin = (u: URL) => PIN_PATH.test(u.pathname);
      for (let hop = 0; url.hostname === 'pin.it' || !isPin(url); hop++) {
        if (url.protocol !== 'https:') throw new RefusedError(`Short links must use https: ${s}`);
        if (hop >= MAX_REDIRECTS) throw new RefusedError(`The short link ${s} redirects too many times`);
        const res = await http.request(url.href, { redirect: 'manual' });
        await res.body?.cancel();
        const location = res.headers.get('location');
        if (res.status < 300 || res.status >= 400 || !location) throw new RefusedError(`The short link ${s} did not lead to a pin`);
        try {
          url = new URL(location, url);
        } catch {
          throw new RefusedError(`The short link ${s} redirects to an invalid address`);
        }
        if (url.protocol !== 'https:' || (url.hostname !== 'pin.it' && !PINTEREST_HOST.test(url.hostname))) {
          throw new RefusedError(`The short link ${s} redirects away from Pinterest`);
        }
      }
    }
    if (!PINTEREST_HOST.test(url.hostname)) throw new RefusedError(`Not a Pinterest pin URL: ${s}`);
    const m = url.pathname.match(/\/pin\/(?:[^/]*--)?(\d+)/);
    if (!m) throw new RefusedError(`Could not find a pin id in ${s}`);
    return m[1]!;
  }

  // ---------- downloads ----------

  async function fetchImage(u: string, size: ImageSize): Promise<FetchedImage> {
    assertPinimg(u);
    const candidates = [...new Set([...RENDITIONS[size].map((s) => resizeUrl(u, s)), u])];
    let lastStatus = 0;
    for (const c of candidates) {
      const res = await http.request(c, { headers: { Referer: `${BASE}/` }, redirect: 'error' }, 1);
      if (!res.ok) {
        await res.body?.cancel();
        lastStatus = res.status;
        continue;
      }
      const mimeType = mimeOf(res);
      if (!mimeType.startsWith('image/')) {
        await res.body?.cancel();
        throw new RefusedError(`${c} answered with ${mimeType || 'no content type'}, not an image`);
      }
      return { url: c, mimeType, bytes: await readCapped(res, MAX_IMAGE_BYTES, c) };
    }
    throw new SourceError(SOURCE, `Could not fetch ${u}: HTTP ${lastStatus}`, lastStatus);
  }

  async function fetchVideo(u: string): Promise<FetchedVideo> {
    assertPinimg(u);
    if (/\.m3u8($|\?)/i.test(u)) {
      throw new RefusedError(`${u} is an HLS stream with no MP4 rendition; open it in Safari or convert it with ffmpeg`);
    }
    // A _720w.cmfv rendition may not exist for small videos; step down before giving up.
    const tries = /_\d+w\.cmfv$/.test(u)
      ? ['720w', '540w', '360w'].map((w) => u.replace(/_\d+w\.cmfv$/, `_${w}.cmfv`))
      : [u];
    let last: Response | undefined;
    for (const t of tries) {
      const res = await http.request(t, { headers: { Referer: `${BASE}/` }, redirect: 'error' }, 1);
      if (res.ok && mimeOf(res).startsWith('video/')) {
        return { url: t, mimeType: mimeOf(res), bytes: await readCapped(res, MAX_VIDEO_BYTES, t) };
      }
      await res.body?.cancel();
      last = res;
    }
    throw new SourceError(
      SOURCE,
      `Could not fetch ${u}: HTTP ${last?.status}${last?.ok ? ` (${mimeOf(last)})` : ''}; try the pin's HLS stream instead`,
      last?.status
    );
  }

  // ---------- Source ----------

  const limitOf = (o: PageOptions | undefined, fallback: number) => o?.limit ?? fallback;

  return {
    id: SOURCE,

    capabilities(): Capabilities {
      return { search: true, related: true, collection: true, get: true, visualSearch: false };
    },

    async search(query, o) {
      const vars = { query, query_uri: encodeURIComponent(query) };
      return paged((bm, pinned) => feed('search', vars, bm, pinned), limitOf(o, 20), o?.cursor, 0, o?.media ?? 'any');
    },

    async related(ref, o) {
      const id = await resolvePinId(ref, 'related');
      return paged((bm, pinned) => feed('related', { pin: id }, bm, pinned), limitOf(o, 20), o?.cursor, 0, o?.media ?? 'any');
    },

    async get(ref) {
      const id = await resolvePinId(ref, 'get');
      const { data } = await call('pin', { pin: id });
      const found = normalizePin({ ...data, is_promoted: false });
      if (!found) throw new SourceError(SOURCE, `Pin ${id} has no image`);
      return { ...found, description: clean(data.description, 2000) ?? found.description };
    },

    async collection(url, o): Promise<CollectionPage> {
      const b = parseBoard(url);
      const { data: board } = await call('board_info', { username: b.username, slug: b.slug, board_path: b.path });
      const vars = { board_id: board?.id, board_path: b.path };
      const page = await paged((bm, pinned) => feed('board', vars, bm, pinned), limitOf(o, 25), o?.cursor, board?.pin_count ?? 0, o?.media ?? 'any');
      const collection: CollectionPage['collection'] = { url: `${BASE}${b.path}` };
      const name = clean(board?.name, 280);
      const description = clean(board?.description);
      const owner = board?.owner?.username;
      if (name) collection.name = name;
      if (description) collection.description = description;
      if (typeof board?.pin_count === 'number') collection.count = board.pin_count;
      if (owner) collection.owner = owner;
      return { ...page, collection };
    },

    fetchImage,
    fetchVideo,
  };
}
