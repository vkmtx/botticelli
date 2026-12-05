// Endpoint registry: for each capability (search, related, board…) an ordered list of
// candidate Pinterest resources. Bundled defaults ship with the package; candidates that
// worked when the first choice failed (or that the hunter discovered) are persisted to a
// small JSON file and tried first from then on. Fixing a moved endpoint is data, not code.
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
      learned = {
        ...learned,
        [capability]: [candidate, ...(learned[capability] ?? []).filter((c) => keyOf(c) !== k)],
      };
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // Owner-only: what the Hunter learned is private to this user. `mode` only applies on creation.
        fs.writeFileSync(file, JSON.stringify(learned, null, 2), { mode: 0o600 });
        if (process.platform !== 'win32') fs.chmodSync(file, 0o600);
      } catch (err) {
        process.stderr.write(
          `[botticelli] could not save endpoint registry to ${file}: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
    },
  };
}
