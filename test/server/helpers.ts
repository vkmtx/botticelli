// Shared fixtures for the server tests: a fake Source, a temp ServerContext and an MCP Client
// connected in memory. No live network.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createDiskCache } from '../../src/cache/disk.js';
import { RefusedError } from '../../src/core/errors.js';
import type {
  Capabilities,
  Capability,
  CollectionInfo,
  FetchedImage,
  HealthReport,
  FetchedVideo,
  ImageSize,
  PageOptions,
  Ref,
  VisualSearchOptions,
} from '../../src/core/types.js';
import { encodeJpeg, type RawImage } from '../../src/pipeline/image.js';
import { ConfigSchema } from '../../src/server/config.js';
import type { ServerContext } from '../../src/server/context.js';
import { createHandleSession } from '../../src/server/handles.js';
import { createBotticelliServer } from '../../src/server/server.js';
import type { Source } from '../../src/sources/types.js';
import type { FrameExtractor } from '../../src/video/types.js';
import { make, pngBytes } from '../pipeline/helpers.js';

export const CDN = 'https://i.example/';

export function makeRef(key: string, over: Partial<Ref> = {}): Ref {
  return {
    source: 'pinterest',
    key,
    id: key,
    pageUrl: `https://www.pinterest.com/pin/${key}/`,
    imageUrl: `${CDN}${key}.jpg`,
    title: key,
    width: 736,
    height: 1104,
    ...over,
  };
}

/** A 72×64 image of random grey blocks seeded by `seed`: distinct seeds give distinct dhashes. */
export function seededImage(seed: string, width = 72, height = 64): RawImage {
  const bytes = createHash('sha256').update(seed).digest();
  const cols = 9;
  const rows = 8;
  return make(width, height, (x, y) => {
    const cell = Math.floor((y * rows) / height) * cols + Math.floor((x * cols) / width);
    const v = bytes[cell % bytes.length]!;
    const tint = bytes[(cell + 7) % bytes.length]!;
    return [v, (v + tint) % 256, 255 - v];
  });
}

export interface FakeSourceOptions {
  id?: string;
  /** Overrides of the default all-true (except visualSearch) Capabilities. */
  capabilities?: Partial<Capabilities>;
  /** Methods to leave out entirely. */
  omit?: Array<Capability | 'fetchVideo'>;
  /** Image per imageUrl; anything else on the CDN gets `seededImage(url)`. */
  images?: Record<string, RawImage>;
  collection?: CollectionInfo;
  /** Refs `search` returns per query; a query not listed gets `refs`. */
  byQuery?: Record<string, Ref[]>;
  /** Adds a `health` method that answers with this. */
  health?: () => Promise<HealthReport>;
  /** Adds a `notice` method. */
  notice?: () => string | undefined;
  /** Adds a `logout` method. */
  logout?: () => Promise<string>;
  /** Adds a `login` method. */
  login?: () => Promise<string>;
  /** Adds an `owns` method: true for a URL on this host. */
  host?: string;
  /** Adds a `prepare` method. */
  prepare?: () => Promise<void>;
}

export interface FakeSource extends Source {
  calls: {
    search: Array<{ query: string; opts?: PageOptions }>;
    related: string[];
    visualSearch: Array<{ ref: string; opts?: VisualSearchOptions }>;
    collection: string[];
    get: string[];
    /** URLs actually served (refused URLs never land here). */
    fetchImage: Array<{ url: string; size: ImageSize }>;
    /** Video URLs actually served. */
    fetchVideo: string[];
  };
}

export function fakeSource(refs: Ref[], opts: FakeSourceOptions = {}): FakeSource {
  const id = opts.id ?? 'pinterest';
  const caps: Capabilities = {
    search: true,
    related: true,
    collection: true,
    get: true,
    visualSearch: false,
    ...opts.capabilities,
  };
  const calls: FakeSource['calls'] = {
    search: [],
    related: [],
    visualSearch: [],
    collection: [],
    get: [],
    fetchImage: [],
    fetchVideo: [],
  };
  const page = (o?: PageOptions, pool: Ref[] = refs) => {
    const start = o?.cursor ? Number(o.cursor) : 0;
    let end = start;
    for (let taken = 0; end < pool.length && taken < (o?.limit ?? pool.length); end++) {
      if (!o?.accepts || o.accepts(pool[end]!)) taken++;
    }
    const out = pool.slice(start, end);
    return end < pool.length ? { refs: out, next: String(end) } : { refs: out };
  };
  /** The options without the `accepts` function and the call's signal, so tests compare plain data. */
  const plain = <T extends PageOptions>(o?: T): T | undefined => {
    if (!o) return o;
    const { accepts: _accepts, signal: _signal, ...rest } = o;
    return rest as T;
  };
  const find = (input: string) => refs.find((r) => r.key === input || r.id === input || r.pageUrl === input);

  const source: FakeSource = {
    id,
    calls,
    capabilities: () => ({ ...caps }),
    async search(query, o) {
      calls.search.push({ query, opts: plain(o) });
      return page(o, opts.byQuery?.[query] ?? refs);
    },
    async related(ref, o) {
      calls.related.push(ref);
      return page(o);
    },
    async visualSearch(ref, o) {
      calls.visualSearch.push({ ref, opts: plain(o) });
      return page(o);
    },
    async collection(url, o) {
      calls.collection.push(url);
      return { ...page(o), collection: opts.collection ?? { name: 'Fake board', url } };
    },
    async get(input) {
      calls.get.push(input);
      const ref = find(input);
      if (!ref) {
        // A page of this Source that is not a ref: the refusal is final, like a board URL passed to get.
        const final = /^https?:\/\/pages\.fake\.example\//.test(input);
        throw new RefusedError(`${JSON.stringify(input)} is not a ${id} ref`, { final });
      }
      return ref;
    },
    async fetchImage(url, size): Promise<FetchedImage> {
      if (!url.startsWith(CDN)) throw new RefusedError(`Refusing to fetch ${url}: not a ${id} CDN host`);
      calls.fetchImage.push({ url, size });
      const image = opts.images?.[url] ?? seededImage(url);
      return { bytes: pngBytes(image), mimeType: 'image/png', url };
    },
    async fetchVideo(url): Promise<FetchedVideo> {
      if (!url.startsWith(CDN)) throw new RefusedError(`Refusing to fetch ${url}: not a ${id} CDN host`);
      calls.fetchVideo.push(url);
      return { bytes: new TextEncoder().encode(`fake video ${url}`), mimeType: 'video/mp4', url };
    },
  };
  if (opts.health) source.health = opts.health;
  if (opts.notice) source.notice = opts.notice;
  if (opts.logout) source.logout = opts.logout;
  if (opts.login) source.login = opts.login;
  if (opts.host) source.owns = (input) => URL.canParse(input) && new URL(input).host === opts.host;
  if (opts.prepare) source.prepare = opts.prepare;
  for (const m of opts.omit ?? []) delete (source as unknown as Record<string, unknown>)[m];
  return source;
}

/** A Ref with a single-file video of `seconds` seconds (omit it for a video of unknown length). */
export function makeVideoRef(key: string, seconds?: number, over: Partial<Ref> = {}): Ref {
  return makeRef(key, {
    video: { url: `${CDN}${key}.mp4`, width: 720, height: 1280, ...(seconds === undefined ? {} : { seconds }) },
    ...over,
  });
}

export interface FakeFrames extends FrameExtractor {
  calls: {
    duration: string[];
    /** What each `extract` got, plus whether the file was on disk at that moment. */
    extract: Array<{ file: string; times: number[]; width: number; existed: boolean; content: string }>;
  };
}

/** A FrameExtractor that never runs ffmpeg: 160×90 frames, or `fail` thrown from `extract`. */
export function fakeFrames(opts: { duration?: number; durationFail?: Error; fail?: Error } = {}): FakeFrames {
  const calls: FakeFrames['calls'] = { duration: [], extract: [] };
  return {
    calls,
    async duration(file) {
      calls.duration.push(file);
      if (opts.durationFail) throw opts.durationFail;
      return opts.duration ?? 10;
    },
    async extract(file, times, width) {
      const content = await readFile(file, 'utf8').catch(() => '');
      calls.extract.push({ file, times, width, existed: content !== '', content });
      if (opts.fail) throw opts.fail;
      return times.map((_, i) => encodeJpeg(seededImage(`frame${i}`, 160, 90)));
    },
  };
}

const tmpDirs: string[] = [];

/** A ServerContext over a temp cache and Library root. `now` drives the cache clock. */
export async function makeCtx(
  over: Partial<ServerContext> & { now?: () => number } = {}
): Promise<ServerContext & { tmp: string }> {
  const tmp = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-server-')));
  tmpDirs.push(tmp);
  const { now, ...rest } = over;
  return {
    tmp,
    sources: [fakeSource([])],
    config: ConfigSchema.parse({}),
    root: path.join(tmp, 'refs'),
    cache: createDiskCache({ dir: path.join(tmp, 'cache'), ...(now ? { now } : {}) }),
    handles: createHandleSession(),
    ...rest,
  };
}

/** Removes every temp dir made by `makeCtx`. Call from `afterEach`. */
export async function cleanup(): Promise<void> {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
}

/** An MCP Client talking to `createBotticelliServer(ctx)` in memory. */
export async function connect(ctx: ServerContext): Promise<Client> {
  const server = createBotticelliServer(ctx);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'botticelli-test', version: '0.0.0' });
  await client.connect(clientSide);
  return client;
}
