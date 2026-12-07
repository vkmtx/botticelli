// The command line besides the stdio server: `botticelli login <source>` opens the Source's own login
// page in a browser window and saves the session; `botticelli logout <source>` deletes it. stdout
// gets the answer, stderr the progress line and the errors; a Source picks its own file, so no
// argument ever reaches a path, and no cookie value is ever printed (ADR 0006).
import type { Source } from '../sources/types.js';

export interface CliDeps {
  sources: Source[];
  out: (s: string) => void;
  err: (s: string) => void;
}

/** Runs a subcommand and returns its exit code; `undefined` when argv names none (start the server). */
export async function runCli(argv: string[], deps: CliDeps): Promise<number | undefined> {
  const command = argv[0];
  if (command !== 'login' && command !== 'logout') return undefined;
  const source = deps.sources.find((s) => s.id === argv[1]);
  if (!source) {
    deps.err(`Usage: botticelli ${command} <source>. Sources: ${deps.sources.map((s) => s.id).join(', ')}`);
    return 2;
  }
  let run: () => Promise<string>;
  if (command === 'login') {
    if (!source.login) {
      deps.err(`${source.id} has no interactive login`);
      return 1;
    }
    run = source.login.bind(source);
    deps.err(`A browser window is opening: log in to ${source.id} there. botticelli waits up to 5 minutes.`);
  } else {
    if (!source.logout) {
      deps.err(`${source.id} has no login to log out of`);
      return 1;
    }
    run = source.logout.bind(source);
  }
  try {
    deps.out(await run());
    return 0;
  } catch (err) {
    // The message only: never the stack or `cause`.
    deps.err(err instanceof Error && err.message ? err.message : `${command} failed`);
    return 1;
  }
}
