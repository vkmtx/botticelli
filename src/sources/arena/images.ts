// Where Are.na keeps its images. An original sits on one CloudFront host; `images.are.na` resizes it on
// request, and the whole request (the file, the box to fit) is written in the address itself.

/** Exact hosts: `cloudfront.net` is shared by every customer of that CDN. */
const ORIGINALS = 'd2w9rnfcy7mm78.cloudfront.net';
const RESIZER = 'images.are.na';
export const IMAGE_HOSTS: readonly string[] = [ORIGINALS, RESIZER];

/** The URL if it is https on one of Are.na's image hosts, with no port or user name. */
export function imageUrl(v: unknown): URL | undefined {
  if (typeof v !== 'string') return undefined;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && IMAGE_HOSTS.includes(u.host) && !u.username && !u.password ? u : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The address of an original resized to fit a square of `side` px. Letter for letter what the API gives
 * for its own sizes (400, 800, 1200, 1800), so it asks for files the CDN already holds.
 */
function resized(original: URL, side: number): string {
  const request = {
    bucket: 'arena_images',
    key: decodeURIComponent(original.pathname.slice(1)),
    edits: {
      resize: { width: side, height: side, fit: 'inside', withoutEnlargement: true },
      webp: { quality: 75 },
      stripExif: true,
      jpeg: { quality: 75 },
      rotate: null,
    },
  };
  return `https://${RESIZER}/${Buffer.from(JSON.stringify(request)).toString('base64')}`;
}

/** The addresses to try, best first; the last one is always the image as given. */
export function renditions(image: URL, sides: readonly number[]): string[] {
  // Are.na does not resize GIFs, and an address on the resizer already has its size.
  if (image.host !== ORIGINALS || /\.gif$/i.test(image.pathname)) return [image.href];
  try {
    return [...sides.map((side) => resized(image, side)), image.href];
  } catch {
    return [image.href]; // a path that does not decode
  }
}
