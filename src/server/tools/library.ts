// save, remove, moodboard and library. All but the last write, and only inside the Library root.
// Images come through the Ref's own Source, whose `fetchImage` refuses any non-CDN host.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { RefusedError } from '../../core/errors.js';
import type { Ref } from '../../core/types.js';
import {
  boardFolder,
  findImage,
  MAX_BOARD_NAME,
  noteRef,
  openLibrary,
  type OpenLibrary,
  readBoard,
  removeRef,
  type SavedEntry,
  type Sidecar,
  saveRef,
  writeMoodboard,
} from '../../library/index.js';
import {
  assertLibraryRoot,
  prepare,
  resolveRef,
  type ServerContext,
  sourceFor,
  toolError,
  toolResult,
} from '../context.js';
import { summary } from '../summary.js';

const MAX_REFS = 36;
const MAX_NOTE = 500;
const boardName = z.string().trim().min(1).max(MAX_BOARD_NAME);

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'failed');

export interface SaveOutcome {
  /** The Board's own name: a slug, or the same name in another case, opens it too. */
  board: string;
  /** This save made the Board: with a mistyped name, the first sign of it. */
  created?: true;
  /** index.json was missing or broken: what was done about it. */
  rebuilt?: string;
  saved: Array<{ input: string; stable: string; title?: string; path: string; sidecarPath: string; bytes: number }>;
  failed: Array<{ input: string; error: string }>;
}

async function saveOne(
  ctx: ServerContext,
  board: string,
  input: string,
  note?: string,
  signal?: AbortSignal
): Promise<{ board: string; created?: boolean; rebuilt?: string; entry: SaveOutcome['saved'][number] }> {
  const ref = await resolveRef(ctx, input, { signal });
  signal?.throwIfAborted();
  const stable = ctx.handles.stableFor(ref);
  // Shown so that a wrong pick is seen now, not when the Board is opened. As short as in the lists.
  const { title } = summary(ref) as { title?: string };
  // Already in the Board: answer from the Library, so a repeat save needs no download.
  const found = await readBoard(ctx.root, board);
  const existing = found?.saved.find(
    ({ sidecar }) => sidecar.ref?.source === ref.source && sidecar.ref.key === ref.key
  );
  if (found && existing && note === undefined) {
    const file = { path: existing.path, sidecarPath: `${existing.path}.json`, bytes: existing.sidecar.bytes };
    return { board: found.name, rebuilt: found.rebuilt, entry: { input, stable, title, ...file } };
  }
  const noted = existing && note !== undefined ? await noteRef({ root: ctx.root, board, ref, note }) : undefined;
  if (noted) {
    const { board: name, rebuilt, ...file } = noted;
    return { board: name, rebuilt, entry: { input, stable, title, ...file } };
  }
  // Another Board may have it: then its file is copied, with the palette and dhash of its Sidecar. Its note stays there.
  const copy = await findImage(ctx.root, ref);
  signal?.throwIfAborted();
  const image = copy?.image ?? (await sourceFor(ctx, ref.source).fetchImage(ref.imageUrl, 'original', { signal }));
  const known = savedRef(copy?.sidecar)?.ref;
  // Otherwise dhash and palette come from the (cached) thumbnail, like the rest of the Pipeline.
  const prepared = known?.palette && known.dhash ? known : (await prepare(ctx, [ref], { signal })).refs[0];
  const extra = prepared ? { palette: prepared.palette, dhash: prepared.dhash } : undefined;
  const { board: name, created, rebuilt, ...saved } = await saveRef({
    root: ctx.root,
    board,
    ref,
    image,
    ...(extra ? { extra } : {}),
    ...(note === undefined ? {} : { note }),
  });
  return { board: name, created, rebuilt, entry: { input, stable, title, ...saved } };
}

const optionalText = z.string().optional().catch(undefined);
const optionalMatch = (pattern: RegExp) => z.string().regex(pattern).optional().catch(undefined);
/** At most `max` characters, none of them a control character. */
const plain = (max: number) => new RegExp(`^\\P{Cc}{1,${max}}$`, 'u');
const DHASH = /^[0-9a-f]{16}$/i;
const ISO_TIME = /^\d{4}-\d\d-\d\d(T[\d:.]{5,16}(Z|[+-]\d\d:?\d\d)?)?$/;
const MAX_SOURCE = 64;
const MAX_ID = 300;
const optionalNumber = z.number().optional().catch(undefined);
const HEX = /^#[0-9a-f]{6}$/i;
const palette = z
  .array(z.string().regex(HEX))
  .max(5)
  .optional()
  .catch(undefined);

/**
 * A Sidecar is a file a cloned project can ship, so its Ref is checked before it becomes a Handle:
 * without a source, key and image URL there is no Ref, and any other field of the wrong type is left out. The
 * fields a result shows as they are get their limits here; `summary` and `details` cut the texts and links.
 */
const SidecarShape = z.object({
  savedAt: optionalMatch(ISO_TIME),
  note: optionalText,
  palette,
  dhash: optionalMatch(DHASH),
  ref: z.object({
    source: z.string().regex(plain(MAX_SOURCE)),
    key: z.string().regex(plain(MAX_ID)),
    imageUrl: z.string().min(1),
    id: optionalMatch(plain(MAX_ID)),
    pageUrl: optionalText,
    title: optionalText,
    description: optionalText,
    altText: optionalText,
    width: optionalNumber,
    height: optionalNumber,
    lowRes: z.boolean().optional().catch(undefined),
    dominantColor: optionalText,
    video: z
      .object({ url: z.string(), hls: optionalText, width: optionalNumber, height: optionalNumber, seconds: optionalNumber })
      .optional()
      .catch(undefined),
    sourceLink: optionalText,
    sourceDomain: optionalText,
    collection: z.object({ name: optionalText, url: z.string() }).optional().catch(undefined),
    author: optionalText,
    saves: optionalNumber,
    createdAt: optionalText,
    palette,
    dhash: optionalMatch(DHASH),
  }),
});

function savedRef(sidecar: Sidecar | undefined): Omit<SavedRef, 'file'> | undefined {
  const parsed = SidecarShape.safeParse(sidecar);
  if (!parsed.success) return undefined;
  const { ref, savedAt, note = '', palette: colours = ref.palette, dhash = ref.dhash } = parsed.data;
  const clean = note.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n]/gu, ' ').trim(); // its line breaks stay
  return { ref: { ...ref, palette: colours, dhash }, savedAt, note: [...clean].slice(0, MAX_NOTE).join('') || undefined };
}

interface SavedRef {
  ref: Ref;
  savedAt?: string;
  note?: string;
  file: string;
}

/** The entries whose Sidecar holds a usable Ref. */
const readable = (saved: SavedEntry[]): SavedRef[] =>
  saved.flatMap(({ path: file, sidecar }) => {
    const found = savedRef(sidecar);
    return found ? [{ ...found, file }] : [];
  });

/** The Boards that can be opened, with how many Refs each holds. One that cannot be read never hides the rest. */
async function boardList(library: OpenLibrary): Promise<{ board: string; refs: number }[]> {
  const boards = await Promise.all(
    library.boards.map(async ({ slug }) => {
      const found = await library.read(slug).catch(() => undefined);
      return found && { board: found.name, refs: readable(found.saved).length };
    })
  );
  return boards.filter((b) => b !== undefined);
}

async function noBoard(library: OpenLibrary, board: string): Promise<RefusedError> {
  const names = (await boardList(library)).map((b) => b.board);
  return new RefusedError(
    `There is no Board ${JSON.stringify(board)} in the Library. ${names.length > 0 ? `It has: ${names.join(', ')}` : 'It is empty'}`
  );
}

/** No Handle for a Source that is not installed: nothing could follow it. */
const handleFor = (ctx: ServerContext, ref: Ref): string | undefined =>
  ctx.sources.some((s) => s.id === ref.source) ? ctx.handles.stableFor(ref) : undefined;

interface RemoveOutcome {
  board: string;
  rebuilt?: string;
  removed: Array<{ input: string; stable?: string; title?: string; path: string }>;
  failed: Array<{ input: string; error: string }>;
}

/** save, remove, moodboard, library. */
export function registerLibraryTools(server: McpServer, ctx: ServerContext): void {
  server.registerTool(
    'save',
    {
      description:
        'Save the original image of each Ref (a Handle like #3 or p:3f9a, a pin URL or id) into the ' +
        'Library under the Board, with a Sidecar holding its source, palette and dhash. One failure does ' +
        'not stop the rest. Returns {board, saved, failed}; check the title of each saved Ref. `created: true` means ' +
        'the Board is new: if you meant one that exists, the name was mistyped.',
      inputSchema: {
        refs: z.array(z.string().trim().min(1)).min(1).max(MAX_REFS).describe('Handles (#3, p:3f9a), pin URLs or pin ids'),
        board: boardName.describe('Board to save into: its name or slug. Created when there is none'),
        note: z
          .string()
          .trim()
          .min(1)
          .max(MAX_NOTE)
          .optional()
          .describe(
            'Why these Refs are kept, in the words of the user ("the serif, not the colour"). It goes with every Ref of this call and ' +
              'under its image in the Moodboard. For a Ref already in the Board it replaces the note, without a download'
          ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ refs, board, note }, { signal }) => {
      try {
        // Check the Library root and the Board folder before downloading anything.
        await assertLibraryRoot(ctx);
        await boardFolder(ctx.root, board);
      } catch (err) {
        return toolError(err);
      }
      const out: SaveOutcome = { board, saved: [], failed: [] };
      for (const input of refs) {
        // What is saved stays: the client is gone, so nobody reads the rest of this answer.
        if (signal.aborted) break;
        try {
          const { board: name, created, rebuilt, entry } = await saveOne(ctx, board, input, note, signal);
          out.board = name;
          if (created) out.created = true;
          if (rebuilt) out.rebuilt = rebuilt;
          out.saved.push(entry);
        } catch (err) {
          out.failed.push({ input, error: message(err) });
        }
      }
      const result = toolResult(out);
      return out.saved.length === 0 ? { ...result, isError: true } : result;
    }
  );

  server.registerTool(
    'remove',
    {
      description:
        'Delete saved Refs from a Board: the image, its Sidecar and its entry in the index. It cannot be undone, so ask the user ' +
        'first unless they named what goes. The numbers on a Moodboard (Tab. 07) are not Handles: find the Ref with `library`, ' +
        'and check its title. Only files that `save` wrote are deleted, never the Board folder. One failure does not stop the rest. ' +
        'Returns {board, removed, failed}. A moodboard.html made before still shows the Ref: run `moodboard` again.',
      inputSchema: {
        refs: z
          .array(z.string().trim().min(1))
          .min(1)
          .max(MAX_REFS)
          .describe('Handles (p:3f9a from `library`, or #3 of the last result), or image file names as in the `path` that `library` shows'),
        board: boardName.describe('Name or slug of the Board to remove them from. Other Boards keep their copies'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ refs, board }) => {
      const out: RemoveOutcome = { board, removed: [], failed: [] };
      try {
        await assertLibraryRoot(ctx);
        const library = await openLibrary(ctx.root);
        const found = await library.read(board);
        if (!found) throw await noBoard(library, board);
        out.board = found.name;
        out.rebuilt = library.rebuilt; // a removal that writes a new index says so instead
      } catch (err) {
        return toolError(err);
      }
      for (const input of refs) {
        try {
          // Anything that is not a Handle is a file name, never a URL to look up.
          const { path: file, sidecar, rebuilt } = await removeRef({ root: ctx.root, board, target: ctx.handles.resolve(input) });
          if (rebuilt) out.rebuilt = rebuilt;
          const ref = savedRef(sidecar)?.ref;
          const { title } = (ref ? summary(ref) : {}) as { title?: string };
          out.removed.push({ input, stable: ref && handleFor(ctx, ref), title, path: file });
        } catch (err) {
          out.failed.push({ input, error: message(err) });
        }
      }
      const result = toolResult(out);
      return out.removed.length === 0 ? { ...result, isError: true } : result;
    }
  );

  server.registerTool(
    'moodboard',
    {
      description:
        "Write <library>/<board>/moodboard.html from the Board's saved Refs: masonry of the images, " +
        'consolidated palette and credits. Returns {path, refs, palette}.',
      inputSchema: { board: boardName.describe('Name or slug of a Board with saved Refs') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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

  server.registerTool(
    'library',
    {
      description:
        'What is already saved in the Library. Without `board`: the Boards and how many refs each holds. With `board`: ' +
        'its saved refs, newest first, each with a stable Handle that works in look, palette and get, and the path of the ' +
        'image. Check it before searching for something the project may already have. Does not renumber. Reads only.',
      inputSchema: {
        board: boardName.optional().describe('Name or slug of a Board. Leave out to list the Boards'),
        limit: z.number().int().min(1).max(100).optional().describe('How many Refs, newest first'),
        offset: z.number().int().min(0).optional().describe('How many Refs to skip: the `next` of the result before'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ board, limit, offset = 0 }) => {
      try {
        await assertLibraryRoot(ctx);
        const library = await openLibrary(ctx.root);
        const { rebuilt } = library;
        if (board === undefined) return toolResult({ boards: await boardList(library), rebuilt });
        const found = await library.read(board);
        if (!found) throw await noBoard(library, board);
        const all = readable(found.saved);
        const end = offset + (limit ?? ctx.config.search.limit);
        const refs = all
          .reverse()
          .slice(offset, end)
          .map(({ ref, savedAt, note, file }) => ({
            stable: handleFor(ctx, ref),
            ...summary(ref),
            note,
            savedAt,
            path: file,
          }));
        return toolResult({ board: found.name, rebuilt, total: all.length, refs, ...(end < all.length ? { next: end } : {}) });
      } catch (err) {
        return toolError(err);
      }
    }
  );
}
