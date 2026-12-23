import type { Ref } from '../core/types.js';

const MAX_TITLE = 120;

/** A ref as the tools that list refs show it: what an agent chooses by. `get` gives every field. */
export function summary(ref: Ref): object {
  const title = [...(ref.title ?? ref.altText ?? '')]; // code points, so no emoji is cut in two
  return {
    source: ref.source,
    title: (title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).join('')}…` : title.join('')) || undefined,
    width: ref.width,
    height: ref.height,
    lowRes: ref.lowRes || undefined,
    video: ref.video && { seconds: ref.video.seconds },
    pageUrl: ref.pageUrl,
    sourceDomain: ref.sourceDomain,
    author: ref.author,
    saves: ref.saves,
    palette: ref.palette,
  };
}
