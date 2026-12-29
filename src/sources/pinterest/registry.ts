// Endpoint registry: for each capability (search, related, board…) an ordered list of
// candidate Pinterest resources. Bundled defaults ship with the package; candidates that
// worked when the first choice failed (or that the hunter discovered) are persisted to a
// small JSON file and tried first from then on. Fixing a moved endpoint is data, not code.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bundled from './endpoints.default.json' with { type: 'json' };

/** One way to call a capability. `{name}` placeholders are filled from the call's variables. */
export interface Candidate {
  resource: string;
  handler: string;
  sourceUrl: string;
  options: Record<string, unknown>;
}

export type EndpointTable = Record<string, Candidate[]>;

export interface Registry {
  /** Learned candidates first, then the defaults, without duplicates. */
  candidates(capability: string): Candidate[];
  /** Move a candidate to the front and persist it. Never throws. */
  promote(capability: string, candidate: Candidate): void;
}

export const DEFAULT_ENDPOINTS: EndpointTable = bundled as EndpointTable;

export function defaultRegistryFile(): string {
  return process.env.BOTTICELLI_ENDPOINTS_FILE || path.join(os.homedir(), '.config', 'botticelli', 'endpoints.json');
}

const keyOf = (c: Candidate) => JSON.stringify([c.resource, c.handler, c.sourceUrl, c.options]);

const isCandidate = (c: unknown): c is Candidate => {
  if (!c || typeof c !== 'object') return false;
  const o = c as Record<string, unknown>;
  return (
    typeof o.resource === 'string' &&
    typeof o.handler === 'string' &&
    typeof o.sourceUrl === 'string' &&
    !!o.options &&
    typeof o.options === 'object'
  );
};

function readLearned(file: string): EndpointTable {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: EndpointTable = {};
    for (const [capability, list] of Object.entries(data)) {
      if (Array.isArray(list)) out[capability] = list.filter(isCandidate);
    }
    return out;
  } catch {
    return {};
  }
}

/** Links followed one after the other before giving up, as Linux does. */
const MAX_LINKS = 40;

/**
 * The real path of a folder, also when the last part of it is not there yet. The system reads `..`
 * after a linked folder from where the link leads, so no path is shortened as text.
 */
function realFolder(folder: string): string {
  try {
    return fs.realpathSync.native(folder);
  } catch (err) {
    const parent = path.dirname(folder);
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || parent === folder) throw err;
    return path.join(realFolder(parent), path.basename(folder));
  }
}

/** Where `file` leads once its symlinks are followed, also when the last one points at a file that is not there yet. */
function realTarget(file: string): string {
  let at = file;
  for (let links = 0; links <= MAX_LINKS; links++) {
    at = path.join(realFolder(path.dirname(at)), path.basename(at));
    let link: string;
    try {
      link = fs.readlinkSync(at);
    } catch {
      return at; // not a link: a file, or not there yet
    }
    at = path.isAbsolute(link) ? link : `${path.dirname(at)}${path.sep}${link}`;
  }
  // Links that lead back to themselves have no target: the save fails.
  throw new Error(`more than ${MAX_LINKS} symlinks, one after the other`);
}

/**
 * Replace `file` in one step: a new owner-only file in the same folder is renamed over it, so a process
 * that reads meanwhile sees the old content or the new one, never half. A symlink keeps pointing where it did.
 */
function replaceFile(file: string, text: string): void {
  const target = realTarget(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    // Owner-only: what the Hunter learned is private to this user.
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function createRegistry({
  defaults = DEFAULT_ENDPOINTS,
  file = defaultRegistryFile(),
}: { defaults?: EndpointTable; file?: string } = {}): Registry {
  let learned = readLearned(file);

  return {
    candidates(capability) {
      const out: Candidate[] = [];
      const seen = new Set<string>();
      for (const c of [...(learned[capability] ?? []), ...(defaults[capability] ?? [])]) {
        const k = keyOf(c);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(c);
        }
      }
      return out;
    },

    promote(capability, candidate) {
      const k = keyOf(candidate);
      const promoted = (table: EndpointTable): EndpointTable => ({
        ...table,
        [capability]: [candidate, ...(table[capability] ?? []).filter((c) => keyOf(c) !== k)],
      });
      learned = promoted(learned);
      try {
        // Onto the file as it is now, not as it was at the start: another process may have saved its own since.
        replaceFile(file, JSON.stringify(promoted(readLearned(file)), null, 2));
      } catch (err) {
        process.stderr.write(
          `[botticelli] could not save endpoint registry to ${file}: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
    },
  };
}
