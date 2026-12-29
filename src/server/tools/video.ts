// The video tool: `frames`, a Sheet of stills that shows a video's motion. The network
// stays with the Source (it downloads the file); the extractor only reads that local file (ADR 0005).
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RefusedError } from '../../core/errors.js';
import type { ReadOptions } from '../../core/types.js';
import { decode, renderSheet } from '../../pipeline/index.js';
import { createFfmpegFrames } from '../../video/ffmpeg.js';
import type { FrameExtractor } from '../../video/types.js';
import { READ_ONLY, resolveRef, sourceFor, toolError, toolResult, type ServerContext } from '../context.js';

const DEFAULT_COUNT = 8;
/** Width of each extracted still. The Sheet stays under the sheet's 1568 px at four per row. */
const FRAME_WIDTH = 320;

/** Four per row, three when the count splits evenly into threes (6, 9). */
function columnsFor(count: number): number {
  return count % 4 === 0 ? 4 : count % 3 === 0 ? 3 : 4;
}

/** One decimal, so the labels, the JSON and the extractor agree on what "1.3 s" means. */
const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * The file's own length. A Source may round (Pinterest stores whole seconds), and a last frame
 * past the real end has no picture of its own, so the Ref's seconds are only the fallback when the file
 * cannot be measured; with no fallback the measuring error is the one to show.
 */
async function lengthOf(extractor: FrameExtractor, file: string, hint: number | undefined): Promise<number> {
  const fallback = hint !== undefined && hint > 0 ? hint : undefined;
  try {
    const measured = await extractor.duration(file);
    if (measured > 0) return measured;
  } catch (err) {
    if (fallback === undefined) throw err;
  }
  return fallback ?? 0;
}

/** Runs a tool body, with the call's cancel, and turns any throw into an `isError` result with the message only. */
function guard<A>(fn: (args: A, read: ReadOptions) => Promise<CallToolResult>): (args: A, extra: ReadOptions) => Promise<CallToolResult> {
  return async (args, { signal }) => {
    try {
      return await fn(args, { signal });
    } catch (err) {
      return toolError(err);
    }
  };
}

/** The `frames` tool. */
export function registerVideoTools(server: McpServer, ctx: ServerContext): void {
  const extractor = ctx.frames ?? createFfmpegFrames();

  server.registerTool(
    'frames',
    {
      description:
        'Show the motion of a video ref as one Sheet of numbered stills (4 to 12 frames, evenly spaced from the start to just before the end, each labelled with its time in seconds). ' +
        'Use it to read rhythm, transitions and text entrances that a single thumbnail hides. ' +
        'Needs ffmpeg installed (brew install ffmpeg, or set BOTTICELLI_FFMPEG to its path); every other tool works without it. ' +
        '`ref` is a handle (#3, p:3f9a) or a page URL / id of a ref that has a video.',
      inputSchema: {
        ref: z.string().trim().min(1).describe('A handle, page URL or id of a video ref.'),
        count: z.number().int().min(4).max(12).optional().describe(`Stills wanted. Default ${DEFAULT_COUNT}.`),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ ref: input, count }, { signal }) => {
      const n = count ?? DEFAULT_COUNT;
      const ref = await resolveRef(ctx, input, { signal });
      const stable = ctx.handles.stableFor(ref);
      if (!ref.video) throw new RefusedError(`${input} is not a video: it has no video to show frames of`);
      const source = sourceFor(ctx, ref.source);
      if (typeof source.fetchVideo !== 'function') {
        throw new RefusedError(`${source.id} cannot fetch videos, so frames is not available for its refs`);
      }
      signal?.throwIfAborted();
      const video = await source.fetchVideo(ref.video.url, { signal });
      signal?.throwIfAborted();

      const dir = await mkdtemp(path.join(tmpdir(), 'botticelli-frames-'));
      try {
        const file = path.join(dir, 'video');
        await writeFile(file, video.bytes);
        const seconds = await lengthOf(extractor, file, ref.video.seconds);
        if (!(seconds > 0)) throw new RefusedError('The video has no length, so there are no frames to show');
        signal?.throwIfAborted();
        const times = Array.from({ length: n }, (_, i) => (i * seconds) / n);
        const jpegs = await extractor.extract(file, times, FRAME_WIDTH);
        signal?.throwIfAborted();

        const shown = times.map((t) => tenth(t));
        const tiles = jpegs.map((bytes, i) => ({
          image: decode(bytes, 'image/jpeg'),
          label: `${i + 1} · ${shown[i]!.toFixed(1)}s`,
        }));
        const first = tiles[0]!.image;
        const sheet = renderSheet(tiles, {
          columns: columnsFor(n),
          cellWidth: first.width,
          cellHeight: first.height,
        });
        return toolResult({ stable, seconds: tenth(seconds), times: shown }, sheet);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    })
  );
}
