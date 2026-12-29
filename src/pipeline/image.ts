// Decode, resize and encode thumbnails in pure JS (ADR 0003). Everything here works on
// RGBA buffers; the pipeline only ever sees thumbnails, never originals.
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

/** Straight (non-premultiplied) RGBA, 4 bytes per pixel, row-major. */
export interface RawImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Largest width or height we agree to decode. */
export const MAX_DIMENSION = 4096;
const MAX_MEMORY_MB = 256;
/**
 * Most times the scans of a JPEG may go over the image: the decoder walks all of it for each component a scan
 * names, the same one named twice included. An ordinary progressive JPEG adds up to about 15.
 */
const MAX_WALKS = 64;
/**
 * Most rows the frame headers of a JPEG may ask for, over all their components: the decoder builds the rows of
 * every header it meets, also when their width is 0. One image of the largest size has 3 or 4 times 4096.
 */
const MAX_FRAME_ROWS = 64 * MAX_DIMENSION;
/** Most component ids to compare in what looks like headers: ones that overlap could fill a large file. */
const MAX_CHECKS = 1_000_000;

/** Reads the pixel size from the header without decoding, so oversized images are refused cheaply. */
function peekJpegSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1]!;
    if (marker === 0xff || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) {
      i += marker === 0xff ? 1 : 2;
      continue;
    }
    // SOF0..SOF15 except DHT (c4), JPG (c8), DAC (cc) carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
    }
    i += 2 + view.getUint16(i + 2);
  }
  return undefined;
}

/**
 * The ids of the components in every frame header jpeg-js could take, wherever something looks like one. It
 * stops at a frame that is too large or has a sampling factor of 0, so those have none. Refuses a file whose frames
 * together are too much work: one odd frame is allowed, because data after the end of the image can look like it.
 */
function componentIds(jpegBytes: Buffer): Set<number> {
  const ids = new Set<number>();
  let rows = 0;
  let checks = 0;
  for (const marker of ['ffc0', 'ffc1', 'ffc2']) {
    for (let at = jpegBytes.indexOf(marker, 0, 'hex'); at !== -1 && at + 10 <= jpegBytes.length; at = jpegBytes.indexOf(marker, at + 2, 'hex')) {
      const height = jpegBytes.readUInt16BE(at + 5);
      if (height * jpegBytes.readUInt16BE(at + 7) > MAX_DIMENSION ** 2) continue;
      const components = jpegBytes.subarray(at + 10, at + 10 + 3 * jpegBytes[at + 9]!);
      const frame: number[] = [];
      for (let i = 0; i + 1 < components.length; i += 3) {
        const sampling = components[i + 1]!;
        if (sampling >> 4 === 0 || (sampling & 15) === 0) break;
        frame.push(components[i]!);
      }
      checks += frame.length;
      if (frame.length * 3 >= components.length) {
        for (const id of frame) ids.add(id);
        rows += frame.length * (height + 120); // rounded up to whole blocks, of up to 15 at a time
      }
      if (rows > MAX_FRAME_ROWS || checks > MAX_CHECKS) throw new Error('Refusing JPEG whose frame headers ask for more than any image needs');
    }
  }
  return ids;
}

/**
 * Refuses a JPEG whose scans are too much work before jpeg-js sees it: a few bytes are enough to keep it busy for
 * hours. The walk goes over the metadata in front by its lengths, as jpeg-js does, because that may hold a whole
 * JPEG thumbnail. From the first other marker on, jpeg-js does not always follow the lengths, so a walk that does
 * could be led past a scan: there every start-of-scan marker counts, wherever it is. The exception is one that
 * names a component no frame has: jpeg-js fails on it at once, and data after the end of the image is full of them.
 */
function guardScans(bytes: Uint8Array): void {
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!;
    const length = bytes[at + 2]! * 256 + bytes[at + 3]!;
    // APP0..APP15 and COM.
    if (!((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) || length < 2) break;
    at += 2 + length;
  }
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ids = componentIds(buffer);
  let walks = 0;
  let checks = 0;
  for (let found = buffer.indexOf('ffda', at, 'hex'); found !== -1; found = buffer.indexOf('ffda', found + 2, 'hex')) {
    // After the marker and the length: the number of components, two bytes for each, and the range of coefficients.
    const count = buffer[found + 4] ?? 0;
    let named = 0;
    while (named < count && (found + 5 + 2 * named >= buffer.length || ids.has(buffer[found + 5 + 2 * named]!))) named++;
    checks += named;
    if (checks > MAX_CHECKS) throw new Error('Refusing JPEG with too many scan headers');
    if (named < count) continue;
    // Cut short, it would take the end marker of `endMarked` for its own bytes.
    if (found + 8 + 2 * count > buffer.length) throw new Error('Refusing JPEG that ends inside a scan header');
    if (count > 0 && buffer[found + 6 + 2 * count]! > 63) throw new Error('Refusing JPEG with a scan past the 64 coefficients of a block');
    walks += Math.max(1, count);
    if (walks > MAX_WALKS) throw new Error(`Refusing JPEG whose scans go over the image more than ${MAX_WALKS} times`);
  }
}

/** The bytes and an end marker. Without one jpeg-js reads zeros past the end, for every block of every scan. */
function endMarked(bytes: Uint8Array): Uint8Array {
  const marked = new Uint8Array(bytes.length + 2);
  marked.set(bytes);
  marked.set([0xff, 0xd9], bytes.length);
  return marked;
}

const CHUNKS_ALLOWED = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);

/**
 * Walks the whole PNG chunk list by lengths, without inflating anything, and only then lets
 * pngjs see the file. pngjs re-parses every IHDR it meets and inflates interlaced images with
 * no output cap, so the guard must hold for the entire file: exactly one IHDR, first, not
 * interlaced, within the size limit; every chunk inside the buffer; the list ends at IEND; no
 * critical chunk we don't know.
 */
function scanPng(bytes: Uint8Array, view: DataView): { width: number; height: number; end: number } {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || signature.some((v, i) => bytes[i] !== v)) throw new Error('Not a valid PNG: bad signature');
  let size: { width: number; height: number } | undefined;
  let first = true;
  let end = 0;
  for (let o = 8; o < bytes.length && !end; ) {
    if (o + 12 > bytes.length) throw new Error('Not a valid PNG: truncated chunk header');
    const length = view.getUint32(o);
    if (length > bytes.length - o - 12) throw new Error('Not a valid PNG: truncated chunk');
    const type = String.fromCharCode(bytes[o + 4]!, bytes[o + 5]!, bytes[o + 6]!, bytes[o + 7]!);
    if (first && type !== 'IHDR') throw new Error('Not a valid PNG: first chunk is not IHDR');
    first = false;
    if (type === 'IHDR') {
      if (size) throw new Error('Refusing PNG with more than one IHDR chunk');
      if (length !== 13) throw new Error('Not a valid PNG: bad IHDR length');
      size = { width: view.getUint32(o + 8), height: view.getUint32(o + 12) };
      guardSize(size);
      // pngjs inflates interlaced images without an output cap, so a tiny file can allocate
      // gigabytes. CDN thumbnails are not interlaced; refuse rather than risk it.
      if (bytes[o + 8 + 12] !== 0) throw new Error('Refusing interlaced PNG: it cannot be decoded within a memory bound');
    } else if (!CHUNKS_ALLOWED.has(type) && (bytes[o + 4]! & 0x20) === 0) {
      throw new Error(`Refusing PNG with unknown critical chunk "${type}"`);
    }
    o += 12 + length;
    if (type === 'IEND') end = o;
  }
  if (!size) throw new Error('Not a valid PNG: first chunk is not IHDR');
  if (!end) throw new Error('Not a valid PNG: no IEND chunk');
  return { ...size, end };
}

function guardSize(size: { width: number; height: number } | undefined): void {
  if (size && (size.width > MAX_DIMENSION || size.height > MAX_DIMENSION)) {
    throw new Error(`Image is ${size.width}×${size.height}; refusing to decode anything over ${MAX_DIMENSION}×${MAX_DIMENSION}`);
  }
}

/** Decodes a JPEG or PNG into RGBA. Any other type throws. */
export function decode(bytes: Uint8Array, mimeType: string): RawImage {
  const type = mimeType.split(';')[0]!.trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg' || type === 'image/pjpeg') {
    guardSize(peekJpegSize(bytes));
    guardScans(bytes);
    const img = jpeg.decode(endMarked(bytes), {
      useTArray: true,
      formatAsRGBA: true,
      maxMemoryUsageInMB: MAX_MEMORY_MB,
      maxResolutionInMP: (MAX_DIMENSION * MAX_DIMENSION) / 1e6,
    });
    guardSize(img);
    return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  }
  if (type === 'image/png') {
    // pngjs only ever sees what the walk vetted: anything after IEND is cut off.
    const { end } = scanPng(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, end));
    guardSize(png);
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  }
  throw new Error(`Unsupported image type "${mimeType}": only JPEG and PNG are decoded locally`);
}

function checkSize(w: number, h: number): void {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
    throw new Error(`Invalid size ${w}×${h}`);
  }
}

/** Writes premultiplied-alpha floats (RGB already scaled by alpha/255, alpha 0-255) as straight RGBA. */
function store(data: Uint8Array, o: number, r: number, g: number, b: number, a: number): void {
  if (a > 0) {
    const k = 255 / a;
    data[o] = Math.min(255, Math.round(r * k));
    data[o + 1] = Math.min(255, Math.round(g * k));
    data[o + 2] = Math.min(255, Math.round(b * k));
  }
  data[o + 3] = Math.min(255, Math.round(a));
}

/** Per-axis weights for averaging the source pixels covered by each destination pixel. */
function areaWeights(src: number, dst: number): { start: number; weights: number[] }[] {
  const scale = src / dst;
  return Array.from({ length: dst }, (_, d) => {
    const a = d * scale;
    const b = (d + 1) * scale;
    const start = Math.floor(a);
    const end = Math.min(src, Math.ceil(b));
    const weights: number[] = [];
    for (let s = start; s < end; s++) weights.push((Math.min(b, s + 1) - Math.max(a, s)) / scale);
    return { start, weights };
  });
}

/**
 * Box (area) average down to w×h. Exact for shrinking, so fine patterns average out instead of
 * aliasing. Used on its own for hashing and as the first stage of `resize` when shrinking.
 */
export function areaReduce(img: RawImage, w: number, h: number): RawImage {
  checkSize(w, h);
  if (w > img.width || h > img.height) throw new Error('areaReduce only shrinks');
  if (w === img.width && h === img.height) return img;
  const xs = areaWeights(img.width, w);
  const ys = areaWeights(img.height, h);
  // Colour is averaged premultiplied by alpha, so transparent pixels don't drag it towards black.
  // Horizontal pass into floats (premultiplied RGB, alpha), then the vertical pass.
  const tmp = new Float32Array(w * img.height * 4);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < w; x++) {
      const { start, weights } = xs[x]!;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < weights.length; k++) {
        const i = (y * img.width + start + k) * 4;
        const wa = (weights[k]! * img.data[i + 3]!) / 255;
        r += img.data[i]! * wa;
        g += img.data[i + 1]! * wa;
        b += img.data[i + 2]! * wa;
        a += weights[k]! * img.data[i + 3]!;
      }
      const o = (y * w + x) * 4;
      tmp[o] = r;
      tmp[o + 1] = g;
      tmp[o + 2] = b;
      tmp[o + 3] = a;
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const { start, weights } = ys[y]!;
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0, 0];
      for (let k = 0; k < weights.length; k++) {
        const i = ((start + k) * w + x) * 4;
        for (let c = 0; c < 4; c++) sum[c]! += tmp[i + c]! * weights[k]!;
      }
      store(data, (y * w + x) * 4, sum[0]!, sum[1]!, sum[2]!, sum[3]!);
    }
  }
  return { width: w, height: h, data };
}

/**
 * Bilinear resize to w×h (premultiplied by alpha). An axis that shrinks by 2× or more is area-averaged first, so strong
 * downscaling doesn't alias; everything else is plain bilinear.
 */
export function resize(img: RawImage, w: number, h: number): RawImage {
  checkSize(w, h);
  if (w === img.width && h === img.height) return img;
  const pre = areaReduce(img, img.width >= 2 * w ? w : img.width, img.height >= 2 * h ? h : img.height);
  if (pre.width === w && pre.height === h) return pre;
  const data = new Uint8Array(w * h * 4);
  const sx = pre.width / w;
  const sy = pre.height / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(pre.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(pre.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(pre.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(pre.width - 1, x0 + 1);
      const tx = fx - x0;
      const taps: [number, number][] = [
        [(y0 * pre.width + x0) * 4, (1 - tx) * (1 - ty)],
        [(y0 * pre.width + x1) * 4, tx * (1 - ty)],
        [(y1 * pre.width + x0) * 4, (1 - tx) * ty],
        [(y1 * pre.width + x1) * 4, tx * ty],
      ];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const [i, wt] of taps) {
        const wa = (wt * pre.data[i + 3]!) / 255;
        r += pre.data[i]! * wa;
        g += pre.data[i + 1]! * wa;
        b += pre.data[i + 2]! * wa;
        a += wt * pre.data[i + 3]!;
      }
      store(data, (y * w + x) * 4, r, g, b, a);
    }
  }
  return { width: w, height: h, data };
}

export function encodeJpeg(img: RawImage, quality = 82): Uint8Array {
  const out = jpeg.encode({ width: img.width, height: img.height, data: img.data }, quality);
  return new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength);
}
