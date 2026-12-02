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

/** Reads the pixel size from the header without decoding, so oversized images are refused cheaply. */
function peekSize(bytes: Uint8Array, kind: 'jpeg' | 'png'): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === 'png') {
    // 8-byte signature, then the IHDR chunk: length, "IHDR", width, height.
    if (bytes.length < 24) return undefined;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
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

function guardSize(size: { width: number; height: number } | undefined): void {
  if (size && (size.width > MAX_DIMENSION || size.height > MAX_DIMENSION)) {
    throw new Error(`Image is ${size.width}×${size.height}; refusing to decode anything over ${MAX_DIMENSION}×${MAX_DIMENSION}`);
  }
}

/** Decodes a JPEG or PNG into RGBA. Any other type throws. */
export function decode(bytes: Uint8Array, mimeType: string): RawImage {
  const type = mimeType.split(';')[0]!.trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg' || type === 'image/pjpeg') {
    guardSize(peekSize(bytes, 'jpeg'));
    const img = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxMemoryUsageInMB: MAX_MEMORY_MB,
      maxResolutionInMP: (MAX_DIMENSION * MAX_DIMENSION) / 1e6,
    });
    guardSize(img);
    return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  }
  if (type === 'image/png') {
    guardSize(peekSize(bytes, 'png'));
    const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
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
  // Horizontal pass into floats, then vertical pass.
  const tmp = new Float32Array(w * img.height * 4);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < w; x++) {
      const { start, weights } = xs[x]!;
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let k = 0; k < weights.length; k++) sum += img.data[(y * img.width + start + k) * 4 + c]! * weights[k]!;
        tmp[(y * w + x) * 4 + c] = sum;
      }
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const { start, weights } = ys[y]!;
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let k = 0; k < weights.length; k++) sum += tmp[((start + k) * w + x) * 4 + c]! * weights[k]!;
        data[(y * w + x) * 4 + c] = Math.round(sum);
      }
    }
  }
  return { width: w, height: h, data };
}

/**
 * Bilinear resize to w×h. An axis that shrinks by 2× or more is area-averaged first, so strong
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
      for (let c = 0; c < 4; c++) {
        const top = pre.data[(y0 * pre.width + x0) * 4 + c]! * (1 - tx) + pre.data[(y0 * pre.width + x1) * 4 + c]! * tx;
        const bottom = pre.data[(y1 * pre.width + x0) * 4 + c]! * (1 - tx) + pre.data[(y1 * pre.width + x1) * 4 + c]! * tx;
        data[(y * w + x) * 4 + c] = Math.round(top * (1 - ty) + bottom * ty);
      }
    }
  }
  return { width: w, height: h, data };
}

export function encodeJpeg(img: RawImage, quality = 82): Uint8Array {
  const out = jpeg.encode({ width: img.width, height: img.height, data: img.data }, quality);
  return new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength);
}
