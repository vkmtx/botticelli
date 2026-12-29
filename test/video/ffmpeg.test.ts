import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decode } from '../../src/pipeline/index.js';
import { createFfmpegFrames } from '../../src/video/ffmpeg.js';

const hasFfmpeg = spawnSync(process.env.BOTTICELLI_FFMPEG || 'ffmpeg', ['-version']).status === 0;

describe('ffmpeg adapter without ffmpeg', () => {
  it('a missing binary says ffmpeg is needed, how to get it and BOTTICELLI_FFMPEG', async () => {
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: path.resolve('/nonexistent/ffmpeg') } });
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

describe('the program the ffmpeg adapter starts', () => {
  it('on Windows a bare name that PATH does not hold is a missing ffmpeg, and it is never handed to the system', async () => {
    // This machine may well have an ffmpeg that the system would find: the adapter must not ask for it.
    const frames = createFfmpegFrames({ platform: 'win32', env: { Path: 'relative;.' } });
    await expect(frames.duration('/tmp/x.mp4')).rejects.toThrow('ffmpeg is needed for frames but "ffmpeg"');
  });

  it('on Windows a relative BOTTICELLI_FFMPEG is refused', async () => {
    const frames = createFfmpegFrames({ platform: 'win32', env: { BOTTICELLI_FFMPEG: 'bin\\ffmpeg.exe' } });
    await expect(frames.extract('/tmp/x.mp4', [0], 320)).rejects.toThrow(/BOTTICELLI_FFMPEG.*relative path/);
  });
});

// Real Windows only: the lookup there happens inside process creation, which no fake can stand for.
describe.skipIf(process.platform !== 'win32')('the working directory on Windows', () => {
  it('a program there named ffmpeg.exe is not started; the one on PATH is', { timeout: 30_000 }, async () => {
    // The long form: a short 8.3 name in TEMP would spell the same folder in two ways.
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-lookup-test-')));
    const before = process.cwd();
    try {
      const project = path.join(root, 'project');
      const tools = path.join(root, 'tools');
      await mkdir(project);
      await mkdir(tools);
      // Any real program will do. Node refuses ffmpeg's arguments, which reads as "ffmpeg failed".
      await copyFile(process.execPath, path.join(project, 'ffmpeg.exe'));
      const video = path.join(root, 'video');
      await writeFile(video, 'x');
      process.chdir(project);

      const Path = `.;${project};${tools}`;
      await expect(createFfmpegFrames({ env: { Path } }).duration(video)).rejects.toThrow(/ffmpeg is needed/);
      await copyFile(process.execPath, path.join(tools, 'ffmpeg.exe'));
      await expect(createFfmpegFrames({ env: { Path } }).duration(video)).rejects.toThrow(/ffmpeg failed/);
    } finally {
      process.chdir(before);
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});

/** A stand-in for ffmpeg: a Node script whose `body` sees `time` (the `-ss` value). */
async function fakeFfmpeg(dir: string, body: string): Promise<string> {
  const file = path.join(dir, 'fake-ffmpeg');
  const head = `#!${process.execPath}\nconst fs = require('node:fs');\nconst time = Number(process.argv[process.argv.indexOf('-ss') + 1]);\n`;
  await writeFile(file, head + body, { mode: 0o755 });
  return file;
}

// A script with a shebang cannot be started on Windows without a shell.
describe.skipIf(process.platform === 'win32')('ffmpeg adapter with a stand-in program', () => {
  let dir: string;
  let video: string;
  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), 'botticelli-fake-ffmpeg-')));
    await mkdir(path.join(dir, 'clip'));
    video = path.join(dir, 'clip', 'video');
    await writeFile(video, 'x');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const text = (frames: Uint8Array[]) => frames.map((f) => Buffer.from(f).toString());

  it('runs in the folder of the video, not in the folder of the server', async () => {
    const bin = await fakeFfmpeg(dir, 'process.stdout.write(process.cwd());');
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: bin } });
    expect(text(await frames.extract(video, [0], 320))).toEqual([path.join(dir, 'clip')]);
  });

  it('a relative BOTTICELLI_FFMPEG still starts from the folder of the server', async () => {
    const bin = await fakeFfmpeg(dir, 'process.stdout.write("ran");');
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: path.relative(process.cwd(), bin) } });
    expect(text(await frames.extract(video, [0], 320))).toEqual(['ran']);
  });

  const NO_FRAME = 'process.stderr.write("Error: received no packets"); process.exitCode = 1;';

  it('a time with no frame shows the nearest earlier frame, else the nearest later one', async () => {
    const bin = await fakeFfmpeg(dir, `if (time === 0 || time === 3 || time > 4) { ${NO_FRAME} } else process.stdout.write('at ' + time);`);
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: bin } });
    const got = text(await frames.extract(video, [0, 1, 2, 3, 4, 5, 6], 320));
    expect(got).toEqual(['at 1', 'at 1', 'at 2', 'at 2', 'at 4', 'at 4', 'at 4']);
  });

  it('fails when no time gives a frame', async () => {
    const bin = await fakeFfmpeg(dir, NO_FRAME);
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: bin } });
    await expect(frames.extract(video, [1, 2], 320)).rejects.toThrow('ffmpeg found no frame at 1.0, 2.0 s');
  });

  it('times out when the program is gone but a child of it still holds the pipes', async () => {
    const bin = await fakeFfmpeg(
      dir,
      `require('node:child_process').spawn('sleep', ['5'], { stdio: 'inherit', detached: true }).unref();`
    );
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: bin }, timeoutMs: 1500 });
    const started = Date.now();
    await expect(frames.extract(video, [0], 320)).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('any other failure ends the call: the other runs are over when it rejects, and no new one starts', async () => {
    const log = path.join(dir, 'pids');
    // The first run fails once all four are up; the others would go on for a minute.
    const bin = await fakeFfmpeg(
      dir,
      `fs.appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');
const up = () => fs.readFileSync(${JSON.stringify(log)}, 'utf8').trim().split('\\n').length;
if (time === 0) setInterval(() => { if (up() >= 4) { process.stderr.write('broken file'); process.exit(1); } }, 10);
else setTimeout(() => {}, 60_000);`
    );
    const frames = createFfmpegFrames({ env: { BOTTICELLI_FFMPEG: bin } });
    await expect(frames.extract(video, [0, 1, 2, 3, 4, 5, 6, 7], 320)).rejects.toThrow('ffmpeg failed: broken file');
    const pids = (await readFile(log, 'utf8')).trim().split('\n').map(Number);
    expect(pids).toHaveLength(4);
    const alive = pids.filter((pid) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    });
    for (const pid of alive) process.kill(pid, 'SIGKILL');
    expect(alive).toEqual([]);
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

  it.each([
    ['sound longer than the picture', ['testsrc=duration=5:size=320x240:rate=10', '-f', 'lavfi', '-i', 'sine=duration=8']],
    ['one picture every three seconds', ['testsrc=duration=9:size=320x240:rate=1/3']],
  ])('a video with %s gives a still for every time', async (name, [picture, ...rest]) => {
    const file = path.join(dir, `${name}.mp4`);
    const made = spawnSync(
      process.env.BOTTICELLI_FFMPEG || 'ffmpeg',
      ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', picture!, ...rest, '-pix_fmt', 'yuv420p', file],
      { encoding: 'utf8' }
    );
    expect(made.stderr).toBe('');
    const seconds = await frames.duration(file);
    const jpegs = await frames.extract(file, Array.from({ length: 8 }, (_, i) => (i * seconds) / 8), 160);
    expect(jpegs).toHaveLength(8);
    for (const bytes of jpegs) expect(decode(bytes, 'image/jpeg').width).toBe(160);
    expect(Buffer.from(jpegs[7]!).equals(Buffer.from(jpegs[0]!))).toBe(false);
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
