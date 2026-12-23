import { createHash } from 'node:crypto';
import { RefusedError } from '../core/errors.js';
import type { Ref } from '../core/types.js';

/** One Ref of the last result with its two Handles: `#n` (position) and stable (`p:3f9a`). */
export interface Numbered {
  handle: string;
  stable: string;
  ref: Ref;
}

export interface HandleSession {
  /** Replaces the last result and numbers it `#1..#n`; registers every stable Handle. */
  number(refs: Ref[]): Numbered[];
  /** The Ref behind `#n` or a stable Handle of this session, else undefined. */
  lookup(handle: string): Ref | undefined;
  /**
   * The session-unique stable Handle of this Ref, registered if it is new. A Ref already known stays as
   * it is, so one read from a Sidecar (a cloned project can ship it) never replaces what a Source said.
   */
  stableFor(ref: Ref): string;
  /** The same for a Ref that just came from its Source: it replaces the one behind the Handle. */
  fromSource(ref: Ref): string;
  /** `#n` / stable Handle → Ref (unknown → RefusedError); anything else → the trimmed string. */
  resolve(input: string): Ref | string;
}

const POSITION = /^#(\d+)$/;
const STABLE = /^[a-z]:[0-9a-f]{4,16}$/;
const MAX_HEX = 16;

const identity = (ref: Ref) => `${ref.source}\0${ref.key}`;
const digest = (ref: Ref) => createHash('sha256').update(identity(ref)).digest('hex');
const prefix = (ref: Ref) => (ref.source.charAt(0) || 'x').toLowerCase();

function stableOfLength(ref: Ref, hexChars: number): string {
  return `${prefix(ref)}:${digest(ref).slice(0, hexChars)}`;
}

/** First letter of the Source + `:` + first 4 hex of sha256(source NUL key). */
export function stableHandle(ref: Ref): string {
  return stableOfLength(ref, 4);
}

export function createHandleSession(): HandleSession {
  let last: Ref[] = [];
  const byStable = new Map<string, Ref>();
  const stableById = new Map<string, string>();

  function register(ref: Ref, replace: boolean): string {
    const id = identity(ref);
    const known = stableById.get(id);
    if (known) {
      if (replace) byStable.set(known, ref);
      return known;
    }
    for (let len = 4; len <= MAX_HEX; len += 2) {
      const candidate = stableOfLength(ref, len);
      const taken = byStable.get(candidate);
      if (!taken || identity(taken) === id) {
        byStable.set(candidate, ref);
        stableById.set(id, candidate);
        return candidate;
      }
    }
    // 64 bits of sha256 colliding inside one session: refuse rather than alias two Refs.
    throw new RefusedError(`cannot give ${ref.source} ref a unique handle`);
  }

  function lookup(handle: string): Ref | undefined {
    const pos = POSITION.exec(handle);
    if (pos) {
      const n = Number(pos[1]);
      return n >= 1 && n <= last.length ? last[n - 1] : undefined;
    }
    return STABLE.test(handle) ? byStable.get(handle) : undefined;
  }

  return {
    number(refs) {
      const out = refs.map((ref, i) => ({ handle: `#${i + 1}`, stable: register(ref, true), ref }));
      last = refs.slice();
      return out;
    },
    lookup,
    stableFor: (ref) => register(ref, false),
    fromSource: (ref) => register(ref, true),
    resolve(input) {
      const text = input.trim();
      if (POSITION.test(text)) {
        const ref = lookup(text);
        if (!ref) {
          const n = last.length;
          throw new RefusedError(`${text} is not in the last result (it has ${n} ref${n === 1 ? '' : 's'})`);
        }
        return ref;
      }
      if (STABLE.test(text)) {
        const ref = lookup(text);
        if (!ref) throw new RefusedError(`${text} is not a handle from this session`);
        return ref;
      }
      return text;
    },
  };
}
