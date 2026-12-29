import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { CapabilityError, RefusedError } from '../../src/core/errors.js';
import { refId } from '../../src/core/types.js';
import { encodeJpeg } from '../../src/pipeline/image.js';
import {
  cachedSearch,
  prepare,
  requireCapability,
  resolveRef,
  SEARCH_TTL_MS,
  sourceFor,
  thumbnail,
  THUMB_TTL_MS,
  toolError,
  toolResult,
} from '../../src/server/context.js';
import { cleanup, connect, fakeSource, makeCtx, makeRef, seededImage } from './helpers.js';

afterEach(cleanup);

describe('third-party input', () => {
  it('turns an off-CDN URL into an image Ref that the Source refuses to fetch', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    const ref = await resolveRef(ctx, '  https://evil.example/x.jpg ');
    expect(ref).toEqual({
      source: 'pinterest',
      key: createHash('sha256').update('https://evil.example/x.jpg').digest('hex').slice(0, 16),
      imageUrl: 'https://evil.example/x.jpg',
    });
    await expect(thumbnail(ctx, ref, 'thumb')).rejects.toBeInstanceOf(RefusedError);
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('registers a stable Handle for a Ref resolved from a string', async () => {
    const ctx = await makeCtx({ sources: [fakeSource([makeRef('a')])] });
    const ref = await resolveRef(ctx, 'https://evil.example/x.jpg');
    expect(ctx.handles.resolve(ctx.handles.stableFor(ref))).toEqual(ref);
  });

  it('never runs a Handle-shaped string as anything but text', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    await expect(resolveRef(ctx, '#1; rm -rf /')).rejects.toBeInstanceOf(RefusedError);
    expect(source.calls.get).toEqual(['#1; rm -rf /']);
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('keeps the real reason when the Source marks its refusal final', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    for (const url of ['https://pages.fake.example/someone/board/', 'http://pages.fake.example/x']) {
      await expect(resolveRef(ctx, url)).rejects.toThrow(/is not a pinterest ref/);
    }
  });

  it('turns any other refused http(s) URL into an image Ref, whatever its host', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    for (const url of ['https://www.pinterest.com/someone/board/', 'https://evil.example/a.jpg']) {
      const ref = await resolveRef(ctx, url);
      expect(ref.imageUrl).toBe(url);
    }
  });

  it('refuses an unknown Handle', async () => {
    const ctx = await makeCtx();
    await expect(resolveRef(ctx, '#3')).rejects.toBeInstanceOf(RefusedError);
    await expect(resolveRef(ctx, 'p:ffff')).rejects.toBeInstanceOf(RefusedError);
  });

  it('toolError keeps the message and drops the cause, stack and headers', () => {
    const err = new Error('pinterest answered 403', { cause: { headers: 'Cookie: secret' } });
    (err as Error & { headers?: string }).headers = 'Cookie: secret';
    const result = toolError(err);
    const text = JSON.stringify(result);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'pinterest answered 403' }]);
    expect(text).not.toContain('secret');
    expect(text).not.toMatch(/\bat \S+:\d+/);
  });

  it('toolError of a non-Error does not echo the value', () => {
    const result = toolError({ cookie: 'secret' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('cache', () => {
  it('cachedSearch hits the Source once for the same args and again after 24 h', async () => {
    let clock = 1_000_000;
    const source = fakeSource([makeRef('a'), makeRef('b')]);
    const ctx = await makeCtx({ sources: [source], now: () => clock });
    const first = await cachedSearch(ctx, source, 'poster', { limit: 2 });
    const second = await cachedSearch(ctx, source, 'poster', { limit: 2 });
    expect(source.calls.search).toHaveLength(1);
    expect(second).toEqual(first);
    expect(first.refs.map((r) => r.key)).toEqual(['a', 'b']);

    await cachedSearch(ctx, source, 'poster', { limit: 2, media: 'image' });
    expect(source.calls.search).toHaveLength(2);

    clock += SEARCH_TTL_MS + 1;
    await cachedSearch(ctx, source, 'poster', { limit: 2 });
    expect(source.calls.search).toHaveLength(3);
  });

  it('cachedSearch does not keep a page the Source could not finish', async () => {
    const source = fakeSource([makeRef('a')]);
    const inner = source.search.bind(source);
    let cut = true;
    source.search = async (q, o) => ({ ...(await inner(q, o)), next: 'page2', ...(cut ? { partial: true } : {}) });
    const ctx = await makeCtx({ sources: [source] });
    expect((await cachedSearch(ctx, source, 'poster', { limit: 5 })).refs).toHaveLength(1);
    cut = false;
    await cachedSearch(ctx, source, 'poster', { limit: 5 });
    expect(source.calls.search).toHaveLength(2);
    await cachedSearch(ctx, source, 'poster', { limit: 5 });
    expect(source.calls.search).toHaveLength(2);
  });

  it('cachedSearch does not serve a result cached before the Capabilities changed (a login)', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    await cachedSearch(ctx, source, 'poster', { limit: 1 });
    await cachedSearch(ctx, source, 'poster', { limit: 1 });
    expect(source.calls.search).toHaveLength(1);

    const capabilities = source.capabilities();
    source.capabilities = () => ({ ...capabilities, visualSearch: true }); // logged in now
    await cachedSearch(ctx, source, 'poster', { limit: 1 });
    expect(source.calls.search).toHaveLength(2);
    await cachedSearch(ctx, source, 'poster', { limit: 1 });
    expect(source.calls.search).toHaveLength(2);
  });

  it('cachedSearch refuses a Source whose search Capability is off', async () => {
    const source = fakeSource([], { capabilities: { search: false } });
    const ctx = await makeCtx({ sources: [source] });
    await expect(cachedSearch(ctx, source, 'x', { limit: 1 })).rejects.toBeInstanceOf(CapabilityError);
  });

  it('thumbnail fetches once and sniffs the mimeType on a hit', async () => {
    const ref = makeRef('a');
    const source = fakeSource([ref]);
    const ctx = await makeCtx({ sources: [source] });
    const a = await thumbnail(ctx, ref, 'thumb');
    const b = await thumbnail(ctx, ref, 'thumb');
    expect(source.calls.fetchImage).toEqual([{ url: ref.imageUrl, size: 'thumb' }]);
    expect(b.mimeType).toBe('image/png');
    expect(b.bytes).toEqual(a.bytes);
    await thumbnail(ctx, ref, 'medium');
    expect(source.calls.fetchImage).toHaveLength(2);
  });

  it('thumbnail judges the bytes, not the declared type, on the first fetch too', async () => {
    const ref = makeRef('a');
    const source = fakeSource([ref]);
    const jpeg = encodeJpeg(seededImage('a'));
    source.fetchImage = async (url) => ({ bytes: jpeg, mimeType: 'image/png', url });
    const ctx = await makeCtx({ sources: [source] });

    const first = await prepare(ctx, [ref]);
    expect(first.failed).toEqual([]);
    expect(first.refs.map((r) => r.key)).toEqual(['a']);

    const other = makeRef('b');
    expect((await thumbnail(ctx, other, 'thumb')).mimeType).toBe('image/jpeg');
  });

  it('uses the planned TTLs', () => {
    expect(SEARCH_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(THUMB_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe('sources and capabilities', () => {
  it('sourceFor refuses an unknown Source', async () => {
    const ctx = await makeCtx();
    expect(sourceFor(ctx, 'pinterest').id).toBe('pinterest');
    expect(() => sourceFor(ctx, 'arena')).toThrow(RefusedError);
  });

  it('requireCapability names the Source when the Capability is off or the method is absent', () => {
    const off = fakeSource([], { capabilities: { related: false } });
    expect(() => requireCapability(off, 'related')).toThrow(CapabilityError);
    expect(() => requireCapability(off, 'related')).toThrow(/pinterest/);
    const absent = fakeSource([], { omit: ['collection'] });
    expect(() => requireCapability(absent, 'collection')).toThrow(CapabilityError);
    expect(() => requireCapability(fakeSource([]), 'get')).not.toThrow();
  });
});

describe('prepare', () => {
  it('adds dhash and palette, keeps pixels and reports failed thumbnails', async () => {
    const good = [makeRef('a'), makeRef('b'), makeRef('c')];
    const bad = makeRef('x', { imageUrl: 'https://evil.example/x.jpg' });
    const source = fakeSource([...good, bad]);
    const ctx = await makeCtx({ sources: [source] });
    const out = await prepare(ctx, [good[0]!, bad, good[1]!, good[2]!]);
    expect(out.refs.map((r) => r.key)).toEqual(['a', 'b', 'c']);
    for (const r of out.refs) {
      expect(r.dhash).toMatch(/^[0-9a-f]{16}$/);
      expect(r.palette!.length).toBeGreaterThan(0);
      expect(out.pixels.get(refId(r))?.width).toBeGreaterThan(0);
    }
    expect(out.failed).toHaveLength(1);
    expect(out.failed[0]!.ref.key).toBe('x');
    expect(out.failed[0]!.reason).toMatch(/^thumbnail: /);
  });

  it('keeps at most 6 thumbnail fetches in flight', async () => {
    const refs = Array.from({ length: 20 }, (_, i) => makeRef(`k${i}`));
    const source = fakeSource(refs);
    const inner = source.fetchImage.bind(source);
    let inFlight = 0;
    let peak = 0;
    source.fetchImage = async (url, size) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      try {
        return await inner(url, size);
      } finally {
        inFlight--;
      }
    };
    const ctx = await makeCtx({ sources: [source] });
    const out = await prepare(ctx, refs);
    expect(out.refs).toHaveLength(20);
    expect(peak).toBeLessThanOrEqual(6);
    expect(peak).toBeGreaterThan(1);
  });
});

describe('results and server', () => {
  it('toolResult puts one-line JSON first and the optional image second', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    const result = toolResult({ refs: [] }, jpeg);
    expect(result.content[0]).toEqual({ type: 'text', text: '{"refs":[]}' });
    expect(result.content[1]).toEqual({
      type: 'image',
      data: Buffer.from(jpeg).toString('base64'),
      mimeType: 'image/jpeg',
    });
    expect(toolResult({ ok: true }).content).toHaveLength(1);
  });

  it('a connected client sees the fifteen tools', async () => {
    const client = await connect(await makeCtx());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'collection', 'frames', 'get', 'health', 'library', 'login', 'logout', 'look', 'moodboard', 'palette', 'related', 'remove', 'save', 'search', 'visual_search',
    ]);
    await client.close();
  });
});

describe('a cancelled read', () => {
  const aborted = () => AbortSignal.abort(new Error('cancelled'));

  it('cachedSearch starts no search', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    await expect(cachedSearch(ctx, source, 'poster', { limit: 1, signal: aborted() })).rejects.toThrow('cancelled');
    expect(source.calls.search).toEqual([]);
  });

  it('cachedSearch does not key the cache on the signal', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    await cachedSearch(ctx, source, 'poster', { limit: 1, signal: new AbortController().signal });
    await cachedSearch(ctx, source, 'poster', { limit: 1 });
    expect(source.calls.search).toHaveLength(1);
  });

  it('cachedSearch keeps no page a Source returned after the cancel', async () => {
    const source = fakeSource([makeRef('a'), makeRef('b')]);
    const ctx = await makeCtx({ sources: [source] });
    const cancel = new AbortController();
    const search = source.search.bind(source);
    source.search = async (query, opts) => {
      const page = await search(query, opts);
      cancel.abort(new Error('cancelled'));
      return { refs: page.refs.slice(0, 1) }; // cut short
    };
    await expect(cachedSearch(ctx, source, 'poster', { limit: 2, signal: cancel.signal })).rejects.toThrow('cancelled');
    source.search = search;
    expect((await cachedSearch(ctx, source, 'poster', { limit: 2 })).refs).toHaveLength(2);
  });

  it('thumbnail, prepare and resolveRef start nothing', async () => {
    const source = fakeSource([makeRef('a')]);
    const ctx = await makeCtx({ sources: [source] });
    await expect(thumbnail(ctx, makeRef('a'), 'thumb', { signal: aborted() })).rejects.toThrow('cancelled');
    await expect(prepare(ctx, [makeRef('a')], { signal: aborted() })).rejects.toThrow('cancelled');
    await expect(resolveRef(ctx, 'a', { signal: aborted() })).rejects.toThrow('cancelled');
    expect([source.calls.fetchImage, source.calls.get]).toEqual([[], []]);
  });
});
