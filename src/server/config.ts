import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { libraryRoot } from '../library/paths.js';

export const CONFIG_FILE = 'botticelli.config.json';

const FiltersSchema = z
  .object({
    minWidth: z.number().int().positive().optional(),
    orientation: z.enum(['any', 'portrait', 'landscape', 'square']).optional(),
    excludeLowRes: z.boolean().optional(),
    media: z.enum(['any', 'image', 'video']).optional(),
    blockDomains: z.array(z.string()).optional(),
  })
  .strict();

const SearchSchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(24),
  })
  .strict();

/** `botticelli.config.json`: strict at every level, so a stray key (a cookie, a token) is an error. */
export const ConfigSchema = z
  .object({
    library: z.string().min(1).optional(),
    filters: FiltersSchema.default({}),
    search: SearchSchema.default({ limit: 24 }),
  })
  .strict();

export type BotticelliConfig = z.infer<typeof ConfigSchema>;

/**
 * Who chose the Library folder: `env` is BOTTICELLI_LIBRARY, set by whoever launches the server;
 * `file` is `library` in botticelli.config.json, which a cloned project can ship; `default` is
 * `<cwd>/refs`.
 */
export type LibrarySource = 'env' | 'file' | 'default';

/** The parsed file plus where its Library came from. `libraryOrigin` is never read from the file. */
export type LoadedConfig = BotticelliConfig & {
  libraryOrigin?: { source: LibrarySource; cwd: string };
};

function fail(detail: string): never {
  throw new Error(`${CONFIG_FILE}: ${detail}`);
}

/**
 * ` at line L, column C` from the `position N` of a JSON.parse error, or '' when the engine gives
 * none. The rest of its message is dropped: on recent Node it quotes the file around the error.
 */
function jsonPosition(text: string, err: unknown): string {
  const position = /\bposition (\d+)/.exec(err instanceof Error ? err.message : '')?.[1];
  if (position === undefined) return '';
  const before = text.slice(0, Number(position)).split('\n');
  return ` at line ${before.length}, column ${(before.at(-1)?.length ?? 0) + 1}`;
}

/**
 * Reads `<cwd>/botticelli.config.json` (missing → all defaults) and resolves the Library root.
 * Errors name the file and the dotted path of the first bad key; values are never echoed.
 *
 * A non-empty `BOTTICELLI_LIBRARY` in `env` wins over the file's `library` and is the only free
 * choice of folder (outside the project, or a symlink). A `library` from the file must stay inside
 * `cwd`; `libraryOrigin` records which one it was, and assertLibraryRoot enforces it before a write.
 */
export async function loadConfig(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ config: LoadedConfig; root: string }> {
  let text: string | undefined;
  try {
    text = await readFile(path.join(cwd, CONFIG_FILE), 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') fail(`cannot read (${code ?? 'unknown error'})`);
  }

  let raw: unknown = {};
  if (text !== undefined) {
    try {
      raw = JSON.parse(text);
    } catch (err) {
      fail(`invalid JSON${jsonPosition(text, err)}`);
    }
  }

  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? issue.path.map(String).join('.') : '(root)';
    fail(`${where}: ${issue?.message ?? 'invalid'}`);
  }
  const envLibrary = env.BOTTICELLI_LIBRARY;
  const source: LibrarySource = envLibrary ? 'env' : parsed.data.library !== undefined ? 'file' : 'default';
  const config: LoadedConfig = {
    ...parsed.data,
    ...(envLibrary ? { library: envLibrary } : {}),
    libraryOrigin: { source, cwd },
  };
  return { config, root: libraryRoot({ cwd, configured: config.library }) };
}
