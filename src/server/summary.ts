// A Ref as a result carries it. Titles, names, descriptions and links are third-party data, so none
// of them leaves here with control characters or at any length.
import type { CollectionInfo, Ref } from '../core/types.js';

/** A title in a list, where an agent only has to tell the refs apart. */
const MAX_LIST_TITLE = 120;
const MAX_NAME = 200;
const MAX_TEXT = 1000;
const MAX_URL = 2048;
const CONTROL = /\p{Cc}+/gu;

/** `value` on one line, at most `max` characters with an ellipsis; undefined when nothing is left. */
function clip(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;
  const chars = [...value.replace(CONTROL, ' ').trim()]; // code points, so no emoji is cut in two
  return (chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')) || undefined;
}

/** A URL without control characters. A cut one would point somewhere else, so an overlong one is left out. */
export function link(value: string | undefined): string | undefined {
  const clean = value?.replace(CONTROL, '');
  return clean && clean.length <= MAX_URL ? clean : undefined;
}

/** A ref as the tools that list refs show it: what an agent chooses by. `get` gives every field. */
export function summary(ref: Ref): object {
  return {
    source: ref.source,
    title: clip(ref.title ?? ref.altText, MAX_LIST_TITLE),
    width: ref.width,
    height: ref.height,
    lowRes: ref.lowRes || undefined,
    video: ref.video && { seconds: ref.video.seconds },
    pageUrl: link(ref.pageUrl),
    sourceDomain: clip(ref.sourceDomain, MAX_NAME),
    author: clip(ref.author, MAX_NAME),
    saves: ref.saves,
    palette: ref.palette,
  };
}

/** Every field of a ref, as `get` shows it. */
export function details(ref: Ref): object {
  return {
    ...ref,
    title: clip(ref.title, MAX_NAME),
    description: clip(ref.description, MAX_TEXT),
    altText: clip(ref.altText, MAX_TEXT),
    author: clip(ref.author, MAX_NAME),
    sourceDomain: clip(ref.sourceDomain, MAX_NAME),
    createdAt: clip(ref.createdAt, MAX_NAME),
    dominantColor: clip(ref.dominantColor, MAX_NAME),
    imageUrl: link(ref.imageUrl),
    pageUrl: link(ref.pageUrl),
    sourceLink: link(ref.sourceLink),
    video: ref.video && { ...ref.video, url: link(ref.video.url), hls: link(ref.video.hls) },
    collection: ref.collection && { name: clip(ref.collection.name, MAX_NAME), url: link(ref.collection.url) },
  };
}

/** What a Source says about one of its Collections. */
export function collectionDetails(info: CollectionInfo): object {
  return {
    ...info,
    url: link(info.url),
    name: clip(info.name, MAX_NAME),
    owner: clip(info.owner, MAX_NAME),
    description: clip(info.description, MAX_TEXT),
  };
}
