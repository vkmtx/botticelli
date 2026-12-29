// Are.na's JSON → Refs. Shapes from https://api.are.na/v3/openapi.json and real answers (2026-12-29).
import type { CollectionInfo, Ref, RefCollection } from '../../core/types.js';
import { clip, dateOf, isObj, tidy } from '../parse.js';
import { imageUrl } from './images.js';

export const SITE = 'https://www.are.na';
const LOW_RES_BELOW = 500;
const CAPS = { title: 140, description: 2000, altText: 200, name: 280 };

const size = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
/** Are.na gives long texts as `{ markdown, html, plain }`. */
const plain = (v: unknown): string | undefined => (isObj(v) ? tidy(v.plain) : undefined);

/** The site a block was taken from, when it is a web address. */
function webUrl(v: unknown): URL | undefined {
  if (typeof v !== 'string' || !/^https?:\/\//i.test(v)) return undefined;
  try {
    return new URL(v);
  } catch {
    return undefined;
  }
}

/**
 * A block as a Ref; undefined when it has no image we can show: a text, a channel inside the channel, a
 * block still being processed. Links, embeds and attachments come with a preview image, so they are Refs.
 */
export function blockRef(block: unknown, collection?: RefCollection): Ref | undefined {
  if (!isObj(block) || typeof block.id !== 'number' || block.state !== 'available' || !isObj(block.image)) return undefined;
  const { image } = block;
  const url = [image, image.large, image.medium].map((v) => (isObj(v) ? imageUrl(v.src) : undefined)).find(Boolean);
  if (!url) return undefined;

  const id = String(block.id);
  const ref: Ref = { source: 'arena', key: id, id, pageUrl: `${SITE}/block/${id}`, imageUrl: url.href };
  const set = <K extends keyof Ref>(name: K, value: Ref[K] | undefined) => {
    if (value !== undefined) ref[name] = value as Ref[K];
  };
  set('title', clip(tidy(block.title), CAPS.title));
  set('description', clip(plain(block.description), CAPS.description));
  set('altText', clip(tidy(image.alt_text), CAPS.altText));
  set('width', size(image.width));
  set('height', size(image.height));
  if (ref.width !== undefined && ref.width < LOW_RES_BELOW) ref.lowRes = true;
  const from = webUrl(isObj(block.source) ? block.source.url : undefined);
  set('sourceLink', from?.href);
  set('sourceDomain', from?.hostname.replace(/^www\./, ''));
  set('collection', collection);
  set('author', clip(isObj(block.user) ? tidy(block.user.name) : undefined, CAPS.name));
  set('createdAt', dateOf(block.created_at));
  return ref;
}

export interface Channel {
  id: number;
  info: CollectionInfo;
}

/** Undefined when the answer holds no channel. */
export function channelOf(body: unknown): Channel | undefined {
  if (!isObj(body) || body.type !== 'Channel' || typeof body.id !== 'number' || typeof body.slug !== 'string') return undefined;
  const owner = isObj(body.owner) ? tidy(body.owner.slug) : undefined;
  // `/channel/<slug>` is an address the site itself accepts, whoever the owner is.
  const info: CollectionInfo = { url: `${SITE}/${encodeURIComponent(owner ?? 'channel')}/${encodeURIComponent(body.slug)}` };
  const name = clip(tidy(body.title), CAPS.name);
  const description = clip(plain(body.description), CAPS.name);
  if (name) info.name = name;
  if (description) info.description = description;
  if (isObj(body.counts) && typeof body.counts.blocks === 'number') info.count = body.counts.blocks;
  if (owner) info.owner = owner;
  return { id: body.id, info };
}
