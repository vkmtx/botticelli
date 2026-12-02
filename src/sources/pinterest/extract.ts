// Shape-based extraction: any object that looks like a pin is a pin, wherever the response
// buried it. Nothing here depends on the name of a wrapper key, so a reshuffled response
// still parses. Pins become Refs; ads and non-pin objects are dropped.
import { createHash } from 'node:crypto';
import type { Ref, RefVideo } from '../../core/types.js';

const MAX_DEPTH = 40;
/** Renditions of a pin image, best first. */
const RENDITIONS = ['orig', '736x', '564x', '474x', '236x'];
const LOW_RES_BELOW = 500;
const KEPT_TAGS = 5;
const PINTEREST = 'https://www.pinterest.com';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Collapse whitespace; undefined when nothing is left. */
function tidy(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\s+/g, ' ').trim();
  return s || undefined;
}

const positive = (v: unknown): number | undefined => {
  const n = num(v);
  return n !== undefined && n > 0 ? n : undefined;
};

/** Field length caps; a longer text is cut so that it, ellipsis included, fits the cap. */
export const CAPS = { title: 140, description: 160, altText: 200, name: 280, collectionDescription: 280 };
/** A pin looked up by id keeps a longer description (docs/tools.md: up to 2000 characters). */
const LOOKUP_DESCRIPTION_CAP = 2000;

/** Cut to `cap` characters, ending in an ellipsis. Counts code points, so a surrogate pair is never split. */
export function clip(text: string | undefined, cap: number): string | undefined {
  if (text === undefined) return text;
  const points = [...text];
  if (points.length <= cap) return text;
  return `${points.slice(0, cap - 1).join('').trimEnd()}…`;
}

/** The URL if it is https on a pinimg.com subdomain. */
function cdnUrl(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname.endsWith('.pinimg.com') ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function idOf(v: unknown): string | undefined {
  if (typeof v === 'string' && v) return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

interface Picture {
  url: string;
  width?: number;
  height?: number;
}

function bestPicture(images: unknown): Picture | undefined {
  if (!isObj(images)) return undefined;
  const make = (v: unknown): Picture | undefined => {
    if (!isObj(v)) return undefined;
    const url = cdnUrl(v.url);
    return url ? { url, width: num(v.width), height: num(v.height) } : undefined;
  };
  for (const name of RENDITIONS) {
    const hit = make(images[name]);
    if (hit) return hit;
  }
  // An unknown rendition name: take the widest one that has a usable URL.
  return Object.values(images)
    .map(make)
    .filter((p): p is Picture => !!p)
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
}

/**
 * "#a #b … #z Calm UI": when a description carries more than a few hashtags, take them all
 * out, keep the prose and put the first few tags after it.
 */
function trimTagWall(text: string): string {
  const tag = /(?<=^|\s)#[^\s#]+/g; // a `#` that starts the text or follows a space, then everything up to the next space or `#`
  const tags = text.match(tag) ?? [];
  if (tags.length <= KEPT_TAGS) return text;
  const prose = text.replace(tag, ' ').replace(/\s+/g, ' ').trim();
  return [prose, ...tags.slice(0, KEPT_TAGS)].filter(Boolean).join(' ');
}

function dateOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString().slice(0, 10);
}

interface Stream {
  key: string;
  url: string;
  width?: number;
  height?: number;
  seconds?: number;
}

/** Every `video_list` of a pin: plain video pins keep it under `videos`, story pins in their blocks. */
function streamsOf(pin: Obj): Stream[] {
  const lists: unknown[] = [];
  if (isObj(pin.videos)) lists.push(pin.videos.video_list);
  const pages = isObj(pin.story_pin_data) ? pin.story_pin_data.pages : undefined;
  for (const page of Array.isArray(pages) ? pages : []) {
    const blocks = isObj(page) ? page.blocks : undefined;
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (isObj(block) && isObj(block.video)) lists.push(block.video.video_list);
    }
  }
  const out: Stream[] = [];
  for (const list of lists) {
    if (!isObj(list)) continue;
    for (const [key, entry] of Object.entries(list)) {
      if (!isObj(entry)) continue;
      const url = cdnUrl(entry.url);
      if (!url) continue;
      const ms = num(entry.duration);
      out.push({
        key,
        url,
        width: num(entry.width),
        height: num(entry.height),
        seconds: ms === undefined ? undefined : Math.round(ms / 1000),
      });
    }
  }
  return out;
}

const pathOf = (url: string) => new URL(url).pathname;

/** A single-file rendition that Pinterest serves next to an HLS playlist, when we know the pattern. */
function sideBySide(hls: string): string {
  const u = new URL(hls);
  if (u.pathname.includes('/videos/mc/hls/')) {
    u.pathname = u.pathname.replace('/videos/mc/hls/', '/videos/mc/720p/').replace(/\.m3u8$/, '.mp4');
    return u.href;
  }
  if (u.pathname.includes('/videos/iht/hls/')) {
    u.pathname = u.pathname.replace(/\.m3u8$/, '_720w.cmfv');
    return u.href;
  }
  return hls;
}

function videoOf(pin: Obj): RefVideo | undefined {
  const streams = streamsOf(pin);
  const playlist = streams.find((s) => pathOf(s.url).endsWith('.m3u8'));
  const files = streams.filter((s) => pathOf(s.url).endsWith('.mp4'));
  const file =
    files.find((s) => pathOf(s.url).includes('/720p/')) ??
    [...files].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];

  const chosen = file ?? playlist;
  if (!chosen) return undefined;
  const video: RefVideo = { url: file ? file.url : sideBySide(playlist!.url) };
  if (playlist) video.hls = playlist.url;
  if (chosen.width !== undefined) video.width = chosen.width;
  if (chosen.height !== undefined) video.height = chosen.height;
  if (chosen.seconds !== undefined) video.seconds = chosen.seconds;
  return video;
}

function collectionOf(board: unknown): Ref['collection'] {
  if (!isObj(board) || typeof board.url !== 'string') return undefined;
  const url = board.url.startsWith('/') ? `${PINTEREST}${board.url}` : board.url.startsWith('https://') ? board.url : undefined;
  if (!url) return undefined;
  const name = clip(tidy(board.name), CAPS.name);
  return name ? { name, url } : { url };
}

function toRef(pin: Obj, id: string, picture: Picture, byId: boolean): Ref {
  const numeric = /^\d+$/.test(id);
  const ref: Ref = {
    source: 'pinterest',
    key: numeric ? id : createHash('sha1').update(picture.url).digest('hex').slice(0, 16),
    imageUrl: picture.url,
  };
  const set = <K extends keyof Ref>(name: K, value: Ref[K] | undefined) => {
    if (value !== undefined) ref[name] = value as Ref[K];
  };

  if (numeric) {
    ref.id = id;
    ref.pageUrl = `${PINTEREST}/pin/${id}/`;
  }
  set('title', clip(tidy(pin.title) ?? tidy(pin.grid_title), CAPS.title));
  const description = tidy(pin.description);
  set('description', description && clip(trimTagWall(description), byId ? LOOKUP_DESCRIPTION_CAP : CAPS.description));
  set('altText', clip(tidy(pin.auto_alt_text) ?? tidy(pin.alt_text) ?? tidy(pin.seo_alt_text), CAPS.altText));
  set('width', picture.width);
  set('height', picture.height);
  if (picture.width !== undefined && picture.width < LOW_RES_BELOW) ref.lowRes = true;
  if (typeof pin.dominant_color === 'string' && /^#[0-9a-f]{6}$/i.test(pin.dominant_color)) {
    ref.dominantColor = pin.dominant_color.toLowerCase();
  }
  set('video', videoOf(pin));
  if (typeof pin.link === 'string' && /^https?:\/\//i.test(pin.link)) ref.sourceLink = pin.link;
  const domain = tidy(pin.domain);
  if (domain && !/^uploaded by user$/i.test(domain)) ref.sourceDomain = domain;
  set('collection', collectionOf(pin.board));
  const pinner = isObj(pin.pinner) ? pin.pinner : isObj(pin.native_creator) ? pin.native_creator : undefined;
  set('author', tidy(pinner?.username));
  const stats = isObj(pin.aggregated_pin_data) ? pin.aggregated_pin_data.aggregated_stats : undefined;
  set('saves', (isObj(stats) ? positive(stats.saves) : undefined) ?? positive(pin.repin_count));
  set('createdAt', dateOf(pin.created_at));
  return ref;
}

/**
 * Walk a response body and return every pin as a Ref, plus `raw`: how many items the page
 * carried, counting ads, repeats and typed objects that were skipped. Callers page on `raw`,
 * so a page made only of ads does not look like the end of the feed. Ads are dropped, unless
 * `byId` is set: a pin the caller asked for by id is returned even when promoted, and keeps a
 * longer description.
 */
export function extractRefs(body: unknown, opts: { byId?: boolean } = {}): { refs: Ref[]; raw: number } {
  const refs: Ref[] = [];
  const seen = new Set<string>();
  let raw = 0;

  const visit = (node: unknown, depth: number): void => {
    if (depth > MAX_DEPTH || typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const obj = node as Obj;
    const id = idOf(obj.id);
    const type = typeof obj.type === 'string' && obj.type ? obj.type.toLowerCase() : undefined;

    if (type !== undefined && type !== 'pin') {
      raw++; // a story, board, user…: an item of the page, not a result, and nothing inside it counts
      return;
    }
    if (id !== undefined) {
      const picture = bestPicture(obj.images);
      if (picture || type === 'pin') {
        raw++;
        if (picture && (opts.byId || !obj.is_promoted)) {
          const ref = toRef(obj, id, picture, Boolean(opts.byId));
          if (!seen.has(ref.key)) {
            seen.add(ref.key);
            refs.push(ref);
          }
        }
        return;
      }
    }
    for (const value of Object.values(obj)) visit(value, depth + 1);
  };

  visit(body, 0);
  return { refs, raw };
}
