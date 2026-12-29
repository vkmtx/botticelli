// Which program file ffmpeg is. On Windows the system also looks for a bare name in the working
// directory, which is the user's project, so the name is turned into a full path here and only
// folders that PATH names in full count. Elsewhere the system lookup uses PATH alone.
import path from 'node:path';

/** What the lookup reads; injected so it stays pure under test. */
export interface LookupContext {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Working directory of the server. */
  cwd: string;
  isFile(file: string): boolean;
}

/** A drive with a root (`C:\`) or a network share: the only paths that mean the same in every folder. */
const FULL_PATH = /^(?:[a-z]:[\\/]|[\\/]{2})/i;

/** Windows compares names without case, and drops separators, dots and spaces at the end. */
const sameKey = (dir: string) => path.win32.normalize(dir).replace(/[\\. ]+$/, '').toLowerCase();

/** The folders of a Windows PATH. A quoted entry may hold a semicolon. */
function windowsPath(env: NodeJS.ProcessEnv): string[] {
  const key = Object.keys(env)
    .sort()
    .find((k) => k.toUpperCase() === 'PATH');
  const entries = (key && env[key])?.match(/(?:"[^"]*"?|[^";])+/g) ?? [];
  return entries.map((entry) => entry.replaceAll('"', ''));
}

/**
 * What to start for `name` (a bare name, or the path in `BOTTICELLI_FFMPEG`), or undefined when
 * Windows has no such program on PATH. Only `.exe` is tried there: `.cmd` and `.bat` need a shell.
 */
export function findProgram(name: string, { platform, env, cwd, isFile }: LookupContext): string | undefined {
  if (platform !== 'win32') {
    // The program starts in another folder, so a relative path is fixed to the server's one first.
    return name.includes('/') && !path.posix.isAbsolute(name) ? path.posix.resolve(cwd, name) : name;
  }
  if (FULL_PATH.test(name)) return name;
  if (/[\\/:]/.test(name)) {
    const problem = path.win32.isAbsolute(name) ? 'has no drive' : 'is a relative path';
    throw new Error(
      `BOTTICELLI_FFMPEG ${problem} (${JSON.stringify(name)}), which is not accepted on Windows. ` +
        'Set it to the absolute path of ffmpeg.exe, or unset it to use the one on PATH'
    );
  }
  const file = /\.exe$/i.test(name) ? name : `${name}.exe`;
  const here = sameKey(cwd);
  return windowsPath(env)
    .filter((dir) => FULL_PATH.test(dir) && sameKey(dir) !== here)
    .map((dir) => path.win32.join(dir, file))
    .find(isFile);
}
