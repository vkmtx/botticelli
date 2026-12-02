// Finds pins anywhere in a Pinterest response by their shape rather than by a fixed path, so
// a change to the wrapper keys ("results", "data", modules…) doesn't break parsing, and
// normalises them to Refs.
import { createHash } from 'node:crypto';
import type { Ref, RefVideo } from '../../core/types.js';

export const BASE = 'https://www.pinterest.com';

/** Originals no wider than this were only ever uploaded as a thumbnail. */
export const LOW_RES_WIDTH = 500;

type Json = Record<string, any>;

export interface Extracted {
  refs: Ref[];
  /**
   * Items the page actually carried: pins (promoted and duplicate ones included) plus typed
   * objects that were skipped (stories, boards…). Paging stops on this, not on `refs.length`,
   * so a page made only of ads does not look like the end of the feed.
   */
  raw: number;
}

export const clean = (s: unknown, max = 280): string | undefined => {
  if (!s || typeof s !== 'string') return undefined;
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

// Hashtag walls ("#ui #ux #design …") waste tokens; keep the prose and the first few tags.
function tidyTags(s: string | undefined): string | undefined {
  if (!s) return s;
  const tags = s.match(/#[^\s#]+/g) ?? [];
  if (tags.length <= 5) return s;
  const prose = s.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim();
  return `${prose} ${tags.slice(0, 5).join(' ')}`.trim();
}

function pickImage(images: Json | undefined, ...keys: string[]): { url: string; width?: number; height?: number } | undefined {
  for (const k of keys) if (images?.[k]?.url) return images[k];
  return undefined;
}

// Video pins carry their streams either on p.videos (regular video pins, usually HLS only)
// or on story_pin_data blocks (idea pins, usually with MP4 renditions). Prefer a 720p MP4.
// HLS-only pins still have a single-file rendition next to the playlist:
//   mc/hls/<path>.m3u8  -> mc/720p/<path>.mp4
//   iht/hls/<path>.m3u8 -> iht/hls/<path>_720w.cmfv (fragmented MP4, video track only)
const MP4_KEYS = ['V_720P', 'V_EXP7', 'V_EXP6', 'V_EXP5', 'V_EXP4', 'V_EXP3'];

export function pickVideo(p: Json): RefVideo | undefined {
  const lists = [
    p.videos?.video_list,
    ...((p.story_pin_data?.pages as Json[] | undefined) ?? []).flatMap((pg) =>
      ((pg?.blocks as Json[] | undefined) ?? []).map((b) => b?.video?.video_list)
    ),
  ].filter(Boolean) as Json[];
  if (!lists.length) return undefined;
  const all = lists
    .flatMap((vl) => Object.entries(vl).map(([key, v]): Json => ({ key, ...(v as Json) })))
    .filter((v) => v.url);
  const mp4 = MP4_KEYS.map((k) => all.find((v) => v.key === k)).find(Boolean) ?? all.find((v) => /\.mp4($|\?)/.test(v.url));
  const hls = all.find((v) => /\.m3u8($|\?)/.test(v.url));
  const derived = hls?.url
    .replace(/\/videos\/mc\/hls\/(.+)\.m3u8$/, '/videos/mc/720p/$1.mp4')
    .replace(/\/videos\/iht\/hls\/(.+)\.m3u8$/, '/videos/iht/hls/$1_720w.cmfv');
  const best = mp4 ?? hls;
  if (!best) return undefined;
  const url: string | undefined = mp4?.url ?? (derived !== hls?.url ? derived : undefined) ?? hls?.url;
  if (!url) return undefined;
  return strip({
    url,
    hls: hls?.url as string | undefined,
    width: best.width as number | undefined,
    height: best.height as number | undefined,
    seconds: best.duration ? Math.round(best.duration / 1000) : undefined,
  }) as RefVideo;
}

function strip<T extends object>(obj: T): T {
  for (const k of Object.keys(obj) as (keyof T)[]) {
    if (obj[k] === undefined || obj[k] === null || (obj[k] as unknown) === '') delete obj[k];
  }
  return obj;
}

function isoDay(v: unknown): string | undefined {
  if (!v) return undefined;
  const d = new Date(v as string | number);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

export function normalizePin(p: Json | null | undefined): Ref | null {
  if (!p || p.type !== 'pin' || p.is_promoted) return null;
  const orig = pickImage(p.images, 'orig', '736x', '564x', '474x', '236x');
  if (!orig) return null;
  const numeric = /^\d+$/.test(String(p.id));
  const saves = p.aggregated_pin_data?.aggregated_stats?.saves ?? p.repin_count;
  const lowRes = Number(orig.width) > 0 && Number(orig.width) < LOW_RES_WIDTH;
  const ref: Ref = {
    source: 'pinterest',
    key: numeric ? String(p.id) : createHash('sha1').update(orig.url).digest('hex').slice(0, 16),
    id: numeric ? String(p.id) : undefined,
    pageUrl: numeric ? `${BASE}/pin/${p.id}/` : undefined,
    title: clean(p.title || p.grid_title, 140),
    description: clean(tidyTags(clean(p.description, 100_000)), 160),
    altText: clean(p.auto_alt_text || p.seo_alt_text, 200),
    imageUrl: orig.url,
    width: orig.width,
    height: orig.height,
    lowRes: lowRes || undefined,
    dominantColor: p.dominant_color,
    video: pickVideo(p),
    sourceLink: p.link || undefined,
    sourceDomain: p.domain && p.domain !== 'Uploaded by user' ? p.domain : undefined,
    collection: p.board?.url ? strip({ name: p.board.name as string | undefined, url: `${BASE}${p.board.url}` }) : undefined,
    author: p.pinner?.username || undefined,
    saves: Number.isFinite(saves) && saves > 0 ? saves : undefined,
    createdAt: isoDay(p.created_at),
  };
  return strip(ref);
}

const isPinImage = (v: Json | undefined) => typeof v?.url === 'string' && /^https:\/\/[^/]*pinimg\.com\//.test(v.url);
const looksLikePin = (o: Json) =>
  (o.type === undefined || o.type === 'pin') && o.id !== undefined && Object.values(o.images ?? {}).some((v) => isPinImage(v as Json));

export function extractRefs(body: unknown): Extracted {
  const refs: Ref[] = [];
  const seen = new Set<string>();
  let raw = 0;
  const walk = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 40) return;
    if (!Array.isArray(node)) {
      const o = node as Json;
      if (looksLikePin(o)) {
        raw++;
        const ref = normalizePin({ ...o, type: 'pin' });
        if (ref && !seen.has(ref.imageUrl)) {
          seen.add(ref.imageUrl);
          refs.push(ref);
        }
        return;
      }
      // Story modules, boards, users… carry pins of their own that are not results.
      if (typeof o.type === 'string' && o.type !== 'pin') {
        raw++;
        return;
      }
    }
    for (const v of Array.isArray(node) ? node : Object.values(node)) walk(v, depth + 1);
  };
  walk(body, 0);
  return { refs, raw };
}
