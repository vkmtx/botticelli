// The command line besides the stdio server: `botticelli logout <source>`. stdout gets the answer,
// stderr the errors; a Source picks its own file, so no argument ever reaches a path.
import type { Source } from '../sources/types.js';

export interface CliDeps {
  sources: Source[];
  out: (s: string) => void;
  err: (s: string) => void;
}

/** Runs a subcommand and returns its exit code; `undefined` when argv names none (start the server). */
export async function runCli(argv: string[], deps: CliDeps): Promise<number | undefined> {
  if (argv[0] !== 'logout') return undefined;
  const source = deps.sources.find((s) => s.id === argv[1]);
  if (!source) {
    deps.err(`Usage: botticelli logout <source>. Sources: ${deps.sources.map((s) => s.id).join(', ')}`);
    return 2;
  }
  if (!source.logout) {
    deps.err(`${source.id} has no login to log out of`);
    return 1;
  }
  try {
    deps.out(await source.logout());
    return 0;
  } catch (err) {
    // The message only: never the stack or `cause`.
    deps.err(err instanceof Error && err.message ? err.message : 'logout failed');
    return 1;
  }
}
