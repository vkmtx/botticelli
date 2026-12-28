// The real FrameExtractor: ffmpeg as an optional external binary (ADR 0005). It reads one local
// file and nothing else: the arguments are an array (no shell) and `-protocol_whitelist file` makes
// ffmpeg unable to open a URL, whatever the file says. The network stays with the Source.
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findProgram } from './lookup.js';
import type { FrameExtractor } from './types.js';

export interface FfmpegOptions {
  /** Where `BOTTICELLI_FFMPEG` is read, at each call. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Whose lookup rules apply. Defaults to this machine's. */
  platform?: NodeJS.Platform;
  /** Per ffmpeg run. Default 30 s. */
  timeoutMs?: number;
}

const TIMEOUT_MS = 30_000;
const CONCURRENCY = 4;
const MAX_STDOUT = 16 * 1024 * 1024;
const MAX_STDERR = 64 * 1024;
const QUALITY = '3';

/** ffmpeg could not be started: it is not installed, or `BOTTICELLI_FFMPEG` points nowhere. */
export class FfmpegMissingError extends Error {
  constructor(binary: string) {
    super(
      `ffmpeg is needed for frames but ${JSON.stringify(binary)} could not be started. ` +
        'Install it (macOS: brew install ffmpeg; other systems: https://ffmpeg.org/download.html) ' +
        'or set BOTTICELLI_FFMPEG to the path of the ffmpeg binary. Every other tool works without it'
    );
    this.name = 'FfmpegMissingError';
  }
}

interface Run {
  code: number | null;
  stdout: Buffer;
  stderr: string;
}

/** The last lines of ffmpeg's stderr: where it says what went wrong. */
function reason(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.slice(-3).join(' | ').slice(0, 400) || 'no message';
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The folder ffmpeg runs in: the video's own (a temp folder of ours), never the server's, which is
 * the user's project. A folder that does not exist would read as a missing ffmpeg.
 */
function folderOf(file: string): string {
  const dir = path.dirname(file);
  return path.isAbsolute(file) && existsSync(dir) ? dir : tmpdir();
}

/** An ffmpeg-backed FrameExtractor. */
export function createFfmpegFrames(opts: FfmpegOptions = {}): FrameExtractor {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;

  /** The program to start and the name to call it in an error. Read at each call. */
  function binary(): { name: string; program: string } {
    const env = opts.env ?? process.env;
    const name = env.BOTTICELLI_FFMPEG || 'ffmpeg';
    const program = findProgram(name, { platform: opts.platform ?? process.platform, env, cwd: process.cwd(), isFile });
    if (program === undefined) throw new FfmpegMissingError(name);
    return { name, program };
  }

  /** Settles only once ffmpeg is gone, so the caller can remove the folder it ran in. */
  async function run(file: string, args: string[], signal?: AbortSignal): Promise<Run> {
    const { name, program } = binary();
    return new Promise((resolve, reject) => {
      const child = spawn(program, args, {
        cwd: folderOf(file),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const out: Buffer[] = [];
      let outSize = 0;
      let stderr = '';
      let stopped: Error | undefined;
      const stop = (why: Error) => {
        stopped ??= why;
        child.kill('SIGKILL');
        // Already gone, with its pipes held by another process: no `exit` is left to wait for.
        if (child.exitCode !== null || child.signalCode !== null) reject(stopped);
      };
      const onAbort = () => stop(new Error('ffmpeg was stopped'));
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => stop(new Error(`ffmpeg timed out after ${timeoutMs} ms`)), timeoutMs);
      const cleanUp = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };

      child.stdout.on('data', (chunk: Buffer) => {
        if (stopped) return;
        outSize += chunk.length;
        if (outSize > MAX_STDOUT) stop(new Error('ffmpeg wrote more than 16 MB for one frame'));
        else out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_STDERR) stderr += chunk.toString('utf8');
      });
      child.on('error', (err: NodeJS.ErrnoException) => {
        cleanUp();
        reject(
          err.code === 'ENOENT'
            ? new FfmpegMissingError(name)
            : new Error(`ffmpeg could not start: ${err.code ?? err.message}`)
        );
      });
      // A stopped run ends at `exit`: `close` also waits for whoever else holds the pipes.
      child.on('exit', () => {
        if (!stopped) return;
        cleanUp();
        reject(stopped);
      });
      child.on('close', (code) => {
        cleanUp();
        resolve({ code, stdout: Buffer.concat(out), stderr });
      });
    });
  }

  // `-protocol_whitelist` is an input option: it comes before `-i`.
  const input = ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file'];

  /** The still at `time`, or undefined when the video has no picture there (past its last one). */
  async function frame(file: string, time: number, width: number, signal: AbortSignal): Promise<Uint8Array | undefined> {
    const args = [
      ...input,
      '-loglevel',
      'error',
      '-ss',
      time.toFixed(3),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      `scale=${width}:-2`,
      '-c:v',
      'mjpeg',
      '-q:v',
      QUALITY,
      '-f',
      'image2pipe',
      'pipe:1',
    ];
    const res = await run(file, args, signal);
    // A seek past the end gives no packets, which some versions count as a failure.
    if (res.stdout.length === 0 && /received no packets/.test(res.stderr)) return undefined;
    if (res.code !== 0) throw new Error(`ffmpeg failed: ${reason(res.stderr)}`);
    if (res.stdout.length === 0) return undefined;
    return new Uint8Array(res.stdout);
  }

  return {
    async duration(file) {
      // Without an output ffmpeg exits 1 after printing the input's details, `Duration:` among them.
      const res = await run(file, [...input, '-i', file]);
      const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(res.stderr);
      if (!m) {
        throw new Error(
          /Duration:\s*N\/A/.test(res.stderr)
            ? 'ffmpeg could not tell how long the video is'
            : `ffmpeg failed: ${reason(res.stderr)}`
        );
      }
      return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    },

    async extract(file, times, width) {
      const stills = new Array<Uint8Array | undefined>(times.length).fill(undefined);
      const failed = new AbortController();
      let failure: unknown;
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < times.length && !failed.signal.aborted) {
          const i = next++;
          try {
            stills[i] = await frame(file, times[i]!, width, failed.signal);
          } catch (err) {
            // The first failure ends the call; the runs it stops fail after it and say nothing new.
            if (!failed.signal.aborted) failure = err;
            failed.abort();
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, times.length) }, worker));
      if (failed.signal.aborted) throw failure;

      // The length of a file is its longest stream, so the last times can fall after the last
      // picture (sound that goes on, a slideshow). What was on screen then is the picture before.
      const found = stills
        .flatMap((still, i) => (still ? [{ time: times[i]!, still }] : []))
        .sort((a, b) => a.time - b.time);
      return stills.map((still, i) => {
        const shown = still ?? (found.findLast((f) => f.time <= times[i]!) ?? found[0])?.still;
        if (!shown) throw new Error(`ffmpeg found no frame at ${times.map((t) => t.toFixed(1)).join(', ')} s`);
        return shown;
      });
    },
  };
}
