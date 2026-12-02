// save and moodboard: the only tools that write, and they write only inside the Library root.
// Images come through the Ref's own Source, whose `fetchImage` refuses any non-CDN host.
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { assertInside, boardSlug, listBoard, saveRef, writeMoodboard } from '../../library/index.js';
import {
  assertLibraryRoot,
  prepare,
  resolveRef,
  type ServerContext,
  sourceFor,
  toolError,
  toolResult,
} from '../context.js';

const MAX_REFS = 36;
const MAX_BOARD = 120;

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'failed');

export interface SaveOutcome {
  board: string;
  saved: Array<{ input: string; stable: string; path: string; sidecarPath: string; bytes: number }>;
  failed: Array<{ input: string; error: string }>;
}

async function saveOne(ctx: ServerContext, board: string, input: string): Promise<SaveOutcome['saved'][number]> {
  const ref = await resolveRef(ctx, input);
  const stable = ctx.handles.stableFor(ref);
  // Already in the Board: answer from the Library, so a repeat save needs no download.
  const slug = boardSlug(board);
  const existing = (await listBoard(ctx.root, board)).find(
    (s) => s.ref?.source === ref.source && s.ref.key === ref.key
  );
  if (existing) {
    const file = path.join(ctx.root, slug, path.basename(existing.file));
    return { input, stable, path: file, sidecarPath: `${file}.json`, bytes: existing.bytes };
  }
  const image = await sourceFor(ctx, ref.source).fetchImage(ref.imageUrl, 'original');
  // dhash and palette come from the (cached) thumbnail, like the rest of the Pipeline.
  const prepared = (await prepare(ctx, [ref])).refs[0];
  const extra = prepared ? { palette: prepared.palette, dhash: prepared.dhash } : undefined;
  const saved = await saveRef({ root: ctx.root, board, ref, image, ...(extra ? { extra } : {}) });
  return { input, stable, ...saved };
}

/** save, moodboard. */
export function registerLibraryTools(server: McpServer, ctx: ServerContext): void {
  server.registerTool(
    'save',
    {
      description:
        'Download the original image of each Ref (a Handle like #3 or p:3f9a, a pin URL or id) into the ' +
        'Library under the Board, with a Sidecar holding its source, palette and dhash. One failure does ' +
        'not stop the rest. Returns {board, saved, failed}.',
      inputSchema: {
        refs: z.array(z.string().trim().min(1)).min(1).max(MAX_REFS),
        board: z.string().trim().min(1).max(MAX_BOARD),
      },
    },
    async ({ refs, board }) => {
      try {
        // Check the Library root and the Board folder before downloading anything.
        await assertLibraryRoot(ctx);
        assertInside(ctx.root, path.join(ctx.root, boardSlug(board)));
      } catch (err) {
        return toolError(err);
      }
      const out: SaveOutcome = { board, saved: [], failed: [] };
      for (const input of refs) {
        try {
          out.saved.push(await saveOne(ctx, board, input));
        } catch (err) {
          out.failed.push({ input, error: message(err) });
        }
      }
      const result = toolResult(out);
      return out.saved.length === 0 ? { ...result, isError: true } : result;
    }
  );

  server.registerTool(
    'moodboard',
    {
      description:
        "Write <library>/<board>/moodboard.html from the Board's saved Refs: masonry of the images, " +
        'consolidated palette and credits. Returns {path, refs, palette}.',
      inputSchema: { board: z.string().trim().min(1).max(MAX_BOARD) },
    },
    async ({ board }) => {
      try {
        await assertLibraryRoot(ctx);
        return toolResult(await writeMoodboard(ctx.root, board));
      } catch (err) {
        return toolError(err);
      }
    }
  );
}
