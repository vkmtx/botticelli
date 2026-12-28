// BOTTICELLI_TIMEOUT_MS covers the wait for response headers and the silence between body
// chunks, not the whole transfer. A body that stalls or resets is a NetworkError, never an
// endpoint failure.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import type { Candidate } from '../../src/sources/pinterest/registry.js';
import { resourceName, tmpFile } from './helpers.js';

afterEach(() => vi.unstubAllEnvs());

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const CDN = 'https://i.pinimg.com/236x/aa/bb/cc/hash.jpg';

/** A body that sends `chunks` with `gapMs` between them, then optionally never finishes or errors. */
function body(chunks: Uint8Array[], gapMs: number, ending: 'end' | 'stall' | 'reset' = 'end') {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      await sleep(gapMs);
      if (i < chunks.length) return ctl.enqueue(chunks[i++]!);
      if (ending === 'end') return ctl.close();
      if (ending === 'reset') return ctl.error(new TypeError('terminated'));
      await new Promise(() => {}); // stall forever
    },
  });
}

const imageResponse = (b: ReadableStream<Uint8Array>) => new Response(b, { status: 200, headers: { 'content-type': 'image/jpeg' } });
const src = (transport: Transport, ms: string, file = tmpFile()) => {
  vi.stubEnv('BOTTICELLI_TIMEOUT_MS', ms);
  return createPinterestSource({ transport, registryFile: file });
};

describe('timeouts', () => {
  it('a slow but steady body longer than the timeout still arrives', async () => {
    const chunks = [1, 2, 3, 4, 5].map((n) => new Uint8Array([n, n]));
    const s = src(async () => imageResponse(body(chunks, 40)), '120');
    const started = Date.now();
    const out = await s.fetchImage(CDN, 'thumb');
    expect(Date.now() - started).toBeGreaterThan(120);
    expect([...out.bytes]).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });

  it('a body that stalls mid-stream is a NetworkError', async () => {
    const s = src(async () => imageResponse(body([new Uint8Array([1])], 5, 'stall')), '80');
    const err = await s.fetchImage(CDN, 'thumb').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect((err as NetworkError).host).toBe('i.pinimg.com');
  });

  it('a body that resets mid-stream is a NetworkError', async () => {
    const s = src(async () => imageResponse(body([new Uint8Array([1])], 5, 'reset')), '1000');
    await expect(s.fetchImage(CDN, 'thumb')).rejects.toBeInstanceOf(NetworkError);
  });

  it('headers that never arrive are a NetworkError', async () => {
    const s = src(() => new Promise<Response>(() => {}), '60');
    await expect(s.fetchImage(CDN, 'thumb')).rejects.toBeInstanceOf(NetworkError);
  });

  // setTimeout fires at once for a negative or an over-long wait, so each of these used to fail every request
  it.each(['-5', '0.5', '1e12', '2147483648', 'Infinity', 'soon', '0', ''])('a BOTTICELLI_TIMEOUT_MS of "%s" counts as unset', async (ms) => {
    const s = src(async () => {
      await sleep(30);
      return imageResponse(body([new Uint8Array([1])], 5));
    }, ms);
    expect((await s.fetchImage(CDN, 'thumb')).bytes).toHaveLength(1);
  });

  it('a stalled resource body does not fail over to the next endpoint or promote anything', async () => {
    const dead: Candidate = { resource: 'FirstResource', handler: 'www/pin/[id].js', sourceUrl: '/pin/{pin}/', options: { pin: '{pin}' } };
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const seeded = JSON.stringify({ related: [dead] }, null, 2);
    fs.writeFileSync(file, seeded);
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(resourceName(url));
      const head = new TextEncoder().encode('{"resource_response":{"data":[');
      return new Response(body([head], 5, 'stall'), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const s = src(transport, '80', file);
    await expect(s.related!('1128714725389331478')).rejects.toBeInstanceOf(NetworkError);
    expect(calls).toEqual(['FirstResource']);
    expect(fs.readFileSync(file, 'utf8')).toBe(seeded);
  });

  it('a body that is genuinely not JSON is still a source error that can fail over', async () => {
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(resourceName(url));
      return new Response('<html>nope</html>', { status: 200 });
    };
    const s = src(transport, '1000');
    await expect(s.related!('1128714725389331478')).rejects.toThrow(/non-JSON/);
    expect(calls).toEqual(['RelatedPinFeedResource', 'RelatedModulesResource']);
  });

  it('downloads ask the transport not to follow redirects', async () => {
    const inits: (RequestInit | undefined)[] = [];
    const transport: Transport = async (url, init) => {
      inits.push(init);
      const type = url.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
      return new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': type } });
    };
    const s = src(transport, '1000');
    await s.fetchImage(CDN, 'thumb');
    await s.fetchVideo('https://v1.pinimg.com/videos/mc/720p/a/b/c/x.mp4');
    expect(inits.map((i) => i?.redirect)).toEqual(['error', 'error']);
  });
});
