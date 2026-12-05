import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decode } from '../../src/pipeline/index.js';
import { createFfmpegFrames } from '../../src/video/ffmpeg.js';

const hasFfmpeg = spawnSync(process.env.BOTTICELLI_FFMPEG || 'ffmpeg', ['-version']).status === 0;

describe('ffmpeg adapter without ffmpeg', () => {
  it('a missing binary says ffmpeg is needed, how to get it and BOTTICELLI_FFMPEG', async () => {
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: '/nonexistent/ffmpeg' } });
    for (const run of [() => frames.extract('/tmp/x.mp4', [0], 320), () => frames.duration('/tmp/x.mp4')]) {
      const err = await run().then(
        () => undefined,
        (e: unknown) => e as Error
      );
      expect(err?.message).toContain('ffmpeg is needed');
      expect(err?.message).toContain('brew install ffmpeg');
      expect(err?.message).toContain('https://ffmpeg.org/download.html');
      expect(err?.message).toContain('BOTTICELLI_FFMPEG');
    }
  });
});

describe.skipIf(!hasFfmpeg)('ffmpeg adapter with the real binary', () => {
  let dir: string;
  let video: string;
  const frames = createFfmpegFrames();

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'botticelli-ffmpeg-test-'));
    video = path.join(dir, 'fixture.mp4');
    const made = spawnSync(
      process.env.BOTTICELLI_FFMPEG || 'ffmpeg',
      ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x240:rate=10', '-pix_fmt', 'yuv420p', video],
      { encoding: 'utf8' }
    );
    if (made.status !== 0) throw new Error(`could not make the fixture: ${made.stderr}`);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('extracts one valid JPEG per time, scaled to the width with the aspect kept', async () => {
    const jpegs = await frames.extract(video, [0, 1, 2.5], 160);
    expect(jpegs).toHaveLength(3);
    for (const bytes of jpegs) {
      expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
      const img = decode(bytes, 'image/jpeg');
      expect(img.width).toBe(160);
      expect(img.height).toBe(120);
    }
  });

  it('the frames differ over time (it seeks, it does not repeat the first frame)', async () => {
    const [a, b] = await frames.extract(video, [0, 2], 160);
    expect(Buffer.from(a!).equals(Buffer.from(b!))).toBe(false);
  });

  it('reads the duration', async () => {
    expect(await frames.duration(video)).toBeCloseTo(3, 0);
  });

  it('a time past the end is an error, not an empty image', async () => {
    await expect(frames.extract(video, [60], 160)).rejects.toThrow(/frame/i);
  });

  it('a file that is not a video is an error carrying ffmpeg\'s reason', async () => {
    const junk = path.join(dir, 'junk.mp4');
    await writeFile(junk, 'not a video');
    await expect(frames.extract(junk, [0], 160)).rejects.toThrow(/ffmpeg/i);
    await expect(frames.duration(junk)).rejects.toThrow(/ffmpeg/i);
  });

  it('cannot open the network: a URL input is refused and a local server sees no request', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.end('x');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      for (const url of [`http://127.0.0.1:${port}/clip.mp4`, 'https://example.invalid/clip.mp4']) {
        await expect(frames.extract(url, [0], 160)).rejects.toThrow(/ffmpeg failed/);
        await expect(frames.duration(url)).rejects.toThrow(/ffmpeg/);
      }
      expect(hits).toBe(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('kills ffmpeg on timeout', async () => {
    const slow = createFfmpegFrames({ timeoutMs: 1 });
    await expect(slow.extract(video, [0, 1], 160)).rejects.toThrow(/timed out/i);
  });
});
