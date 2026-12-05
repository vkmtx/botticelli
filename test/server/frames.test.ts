import { access } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { decode } from '../../src/pipeline/index.js';
import { cleanup, connect, fakeFrames, fakeSource, makeCtx, makeRef, makeVideoRef } from './helpers.js';

afterEach(cleanup);

type Result = Awaited<ReturnType<Client['callTool']>>;
type Content = Array<{ type: string; text?: string; mimeType?: string; data?: string }>;

const content = (r: Result) => r.content as Content;
const text = (r: Result) => content(r)[0]!.text!;
// biome-ignore lint/suspicious/noExplicitAny: each tool returns its own shape
const json = (r: Result) => JSON.parse(text(r)) as Record<string, any>;
const call = (client: Client, name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });
const exists = (p: string) => access(p).then(() => true, () => false);

describe('frames: a video Ref as a Sheet of stills', () => {
  it('count 8 of a 10 s video: one image, evenly spaced times, the bytes reach the extractor', async () => {
    const source = fakeSource([makeVideoRef('clip', 10)]);
    const frames = fakeFrames({ duration: 10 });
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });

    const res = await call(client, 'frames', { ref: '#1', count: 8 });
    expect(res.isError).toBeFalsy();
    const body = json(res);
    expect(body.seconds).toBe(10);
    expect(body.times).toEqual([0, 1.3, 2.5, 3.8, 5, 6.3, 7.5, 8.8]);
    expect(body.stable).toMatch(/^p:[0-9a-f]{4,}$/);

    const image = content(res)[1]!;
    expect(image.type).toBe('image');
    expect(image.mimeType).toBe('image/jpeg');
    const sheet = decode(Buffer.from(image.data!, 'base64'), 'image/jpeg');
    // 4×2 grid of 160×90 frames with an 8 px gap around and between the cells.
    expect(sheet.width).toBe(4 * 160 + 5 * 8);
    expect(sheet.height).toBe(2 * 90 + 3 * 8);

    expect(source.calls.fetchVideo).toEqual(['https://i.example/clip.mp4']);
    expect(frames.calls.extract).toHaveLength(1);
    expect(frames.calls.extract[0]!.content).toBe('fake video https://i.example/clip.mp4');
    expect(frames.calls.extract[0]!.times).toHaveLength(8);
    expect(frames.calls.duration).toEqual([frames.calls.extract[0]!.file]);
  });

  it('count defaults to 8 and a 6-frame count of 12 s lands on a 3×2 grid', async () => {
    const source = fakeSource([makeVideoRef('clip', 12)]);
    const client = await connect(await makeCtx({ sources: [source], frames: fakeFrames({ duration: 12 }) }));
    await call(client, 'search', { query: 'x' });
    expect(json(await call(client, 'frames', { ref: '#1' })).times).toHaveLength(8);

    const six = await call(client, 'frames', { ref: '#1', count: 6 });
    expect(json(six).times).toEqual([0, 2, 4, 6, 8, 10]);
    const sheet = decode(Buffer.from(content(six)[1]!.data!, 'base64'), 'image/jpeg');
    expect(sheet.width).toBe(3 * 160 + 4 * 8);
  });

  it('asks the extractor for the duration when the Ref does not know it', async () => {
    const source = fakeSource([makeVideoRef('clip')]);
    const frames = fakeFrames({ duration: 4 });
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const body = json(await call(client, 'frames', { ref: '#1', count: 4 }));
    expect(body.seconds).toBe(4);
    expect(body.times).toEqual([0, 1, 2, 3]);
    expect(frames.calls.duration).toHaveLength(1);
    expect(frames.calls.duration[0]).toBe(frames.calls.extract[0]!.file);
  });

  it('uses the length measured in the file, not the Ref\'s rounded seconds: a 2.6 s clip stored as 3', async () => {
    const source = fakeSource([makeVideoRef('clip', 3)]);
    const frames = fakeFrames({ duration: 2.6 });
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const body = json(await call(client, 'frames', { ref: '#1', count: 8 }));
    expect(body.seconds).toBe(2.6);
    // i * 2.6 / 8 by hand: 0, .325, .65, .975, 1.3, 1.625, 1.95, 2.275, each to one decimal.
    expect(body.times).toEqual([0, 0.3, 0.7, 1, 1.3, 1.6, 2, 2.3]);
    expect(Math.max(...frames.calls.extract[0]!.times)).toBeLessThan(2.6);
  });

  it('falls back to the Ref\'s seconds when measuring the file fails', async () => {
    const source = fakeSource([makeVideoRef('clip', 4)]);
    const frames = fakeFrames({ durationFail: new Error('ffmpeg could not tell how long the video is') });
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1', count: 4 });
    expect(res.isError).toBeFalsy();
    const body = json(res);
    expect(body.seconds).toBe(4);
    expect(body.times).toEqual([0, 1, 2, 3]);
    expect(frames.calls.duration).toHaveLength(1);
  });

  it('a clip of under half a second keeps its measured length instead of "no length"', async () => {
    const source = fakeSource([makeVideoRef('clip', 0)]);
    const client = await connect(await makeCtx({ sources: [source], frames: fakeFrames({ duration: 0.4 }) }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1', count: 4 });
    expect(res.isError).toBeFalsy();
    expect(json(res).times).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('refuses a video with no length from either the file or the Ref', async () => {
    const source = fakeSource([makeVideoRef('clip')]);
    const frames = fakeFrames({ durationFail: new Error('ffmpeg could not tell how long the video is') });
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('could not tell how long');
  });

  it('resolves a page URL like get does', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)]);
    const client = await connect(await makeCtx({ sources: [source], frames: fakeFrames({ duration: 5 }) }));
    const res = await call(client, 'frames', { ref: 'https://www.pinterest.com/pin/clip/', count: 5 });
    expect(res.isError).toBeFalsy();
    expect(json(res).times).toEqual([0, 1, 2, 3, 4]);
  });

  it('rejects a count outside 4..12 at the schema', async () => {
    const client = await connect(await makeCtx({ sources: [fakeSource([makeVideoRef('clip', 5)])], frames: fakeFrames() }));
    await call(client, 'search', { query: 'x' });
    expect((await call(client, 'frames', { ref: '#1', count: 3 })).isError).toBe(true);
    expect((await call(client, 'frames', { ref: '#1', count: 13 })).isError).toBe(true);
  });
});

describe('frames: refusals and errors', () => {
  it('a Ref without video is "not a video" and nothing is downloaded', async () => {
    const source = fakeSource([makeRef('still')]);
    const frames = fakeFrames();
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('is not a video');
    expect(source.calls.fetchVideo).toEqual([]);
    expect(frames.calls.extract).toEqual([]);
  });

  it('a Source without fetchVideo is refused, naming the source', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)], { omit: ['fetchVideo'] });
    const frames = fakeFrames();
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('pinterest');
    expect(text(res)).toContain('video');
    expect(frames.calls.extract).toEqual([]);
  });

  it('a video URL off the CDN is refused by the Source and never reaches the extractor', async () => {
    const source = fakeSource([makeVideoRef('clip', 5, { video: { url: 'https://evil.example/x.mp4', seconds: 5 } })]);
    const frames = fakeFrames();
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('evil.example');
    expect(frames.calls.extract).toEqual([]);
  });

  it('ffmpeg missing: the extractor message reaches the client and other tools still work', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)]);
    const missing = new Error('ffmpeg is needed for frames: brew install ffmpeg, or set BOTTICELLI_FFMPEG');
    const client = await connect(await makeCtx({ sources: [source], frames: fakeFrames({ fail: missing }) }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1' });
    expect(res.isError).toBe(true);
    expect(text(res)).toBe(missing.message);
    expect((await call(client, 'get', { ref: '#1' })).isError).toBeFalsy();
    expect((await call(client, 'palette', { refs: ['#1'] })).isError).toBeFalsy();
  });
});

describe('frames: the temp dir', () => {
  it('is a fresh dir under the OS temp dir and is gone after success', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)]);
    const frames = fakeFrames();
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    await call(client, 'frames', { ref: '#1' });
    await call(client, 'frames', { ref: '#1' });
    const [a, b] = frames.calls.extract;
    expect(a!.existed).toBe(true);
    expect(path.dirname(path.dirname(a!.file))).toBe(path.resolve(tmpdir()));
    expect(path.dirname(a!.file)).not.toBe(path.dirname(b!.file));
    expect(await exists(path.dirname(a!.file))).toBe(false);
    expect(await exists(path.dirname(b!.file))).toBe(false);
  });

  it('is gone after an extractor error too', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)]);
    const frames = fakeFrames({ fail: new Error('boom') });
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await call(client, 'search', { query: 'x' });
    const res = await call(client, 'frames', { ref: '#1' });
    expect(res.isError).toBe(true);
    expect(frames.calls.extract[0]!.existed).toBe(true);
    expect(await exists(path.dirname(frames.calls.extract[0]!.file))).toBe(false);
  });
});
