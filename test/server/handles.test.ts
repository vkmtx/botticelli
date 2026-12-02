import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { Ref } from '../../src/core/types.js';
import { createHandleSession, stableHandle } from '../../src/server/handles.js';

function makeRef(key: string, over: Partial<Ref> = {}): Ref {
  return { source: 'pinterest', key, imageUrl: `https://i.example/${key}.jpg`, ...over };
}
const hex = (source: string, key: string) =>
  createHash('sha256').update(`${source}\0${key}`).digest('hex');

/** Two pinterest keys whose stable handles share the first 4 hex chars. */
function collidingKeys(): [string, string] {
  const seen = new Map<string, string>();
  for (let i = 0; ; i++) {
    const key = `k${i}`;
    const prefix = hex('pinterest', key).slice(0, 4);
    const other = seen.get(prefix);
    if (other) return [other, key];
    seen.set(prefix, key);
  }
}

describe('resolve — third-party input', () => {
  it('refuses #0 and a position past the last result', () => {
    const s = createHandleSession();
    s.number([makeRef('a'), makeRef('b'), makeRef('c')]);
    expect(() => s.resolve('#0')).toThrow(RefusedError);
    expect(() => s.resolve('#99')).toThrow(RefusedError);
    expect(() => s.resolve('#99')).toThrow('#99 is not in the last result (it has 3 refs)');
  });

  it('refuses #1 before any result', () => {
    expect(() => createHandleSession().resolve('#1')).toThrow(RefusedError);
  });

  it('refuses an unknown stable handle', () => {
    const s = createHandleSession();
    s.number([makeRef('a')]);
    expect(() => s.resolve('p:ffff')).toThrow('p:ffff is not a handle from this session');
    expect(() => s.resolve('p:ffff')).toThrow(RefusedError);
  });

  it('returns p:zzzz (not a handle shape) as a plain string, and never throws for it', () => {
    // `p:zzzz` is not hex, so it is not a stable handle: the tool decides what to do with it.
    expect(createHandleSession().resolve('p:zzzz')).toBe('p:zzzz');
  });

  it('returns "#1; rm -rf /" unchanged as a string (never executed, never a handle)', () => {
    const s = createHandleSession();
    s.number([makeRef('a')]);
    expect(s.resolve('#1; rm -rf /')).toBe('#1; rm -rf /');
  });

  it('trims URLs and ids', () => {
    const s = createHandleSession();
    expect(s.resolve('  https://www.pinterest.com/pin/123/ \n')).toBe('https://www.pinterest.com/pin/123/');
    expect(() => s.resolve(' #1 ')).toThrow(RefusedError);
  });
});

describe('number — check-to-use', () => {
  it('#1 points at the second result while a first-result stable handle still resolves', () => {
    const s = createHandleSession();
    const first = s.number([makeRef('a'), makeRef('b')]);
    const second = s.number([makeRef('x')]);
    expect(s.resolve('#1')).toEqual(makeRef('x'));
    expect(second[0]?.handle).toBe('#1');
    expect(s.resolve(first[1]!.stable)).toEqual(makeRef('b'));
    expect(() => s.resolve('#2')).toThrow('#2 is not in the last result (it has 1 ref)');
  });

  it('keeps the same stable handle for the same ref across results', () => {
    const s = createHandleSession();
    const a = s.number([makeRef('a')]);
    const b = s.number([makeRef('z'), makeRef('a')]);
    expect(b[1]?.stable).toBe(a[0]?.stable);
    expect(b[1]?.handle).toBe('#2');
  });
});

describe('stableHandle / number — happy', () => {
  it('is deterministic and p: + 4 hex for a pinterest ref', () => {
    const ref = makeRef('123456');
    expect(stableHandle(ref)).toMatch(/^p:[0-9a-f]{4}$/);
    expect(stableHandle(ref)).toBe(stableHandle(makeRef('123456', { title: 'other fields ignored' })));
    expect(stableHandle(ref)).toBe(`p:${hex('pinterest', '123456').slice(0, 4)}`);
    expect(stableHandle(makeRef('1', { source: 'arena' }))).toMatch(/^a:[0-9a-f]{4}$/);
  });

  it('numbers 1-based with handle, stable and ref', () => {
    const s = createHandleSession();
    const out = s.number([makeRef('a'), makeRef('b')]);
    expect(out.map((n) => n.handle)).toEqual(['#1', '#2']);
    expect(out[0]).toEqual({ handle: '#1', stable: stableHandle(makeRef('a')), ref: makeRef('a') });
    expect(s.lookup('#2')).toEqual(makeRef('b'));
    expect(s.lookup(out[0]!.stable)).toEqual(makeRef('a'));
    expect(s.lookup('#3')).toBeUndefined();
  });

  it('lengthens a colliding stable handle to 6 hex, and both resolve to their own ref', () => {
    const [k1, k2] = collidingKeys();
    const s = createHandleSession();
    const out = s.number([makeRef(k1), makeRef(k2)]);
    expect(out[0]?.stable).toBe(`p:${hex('pinterest', k1).slice(0, 4)}`);
    expect(out[1]?.stable).toBe(`p:${hex('pinterest', k2).slice(0, 6)}`);
    expect(s.resolve(out[0]!.stable)).toEqual(makeRef(k1));
    expect(s.resolve(out[1]!.stable)).toEqual(makeRef(k2));
  });

  it('stableFor registers a ref outside a numbered result', () => {
    const s = createHandleSession();
    const stable = s.stableFor(makeRef('solo'));
    expect(stable).toBe(stableHandle(makeRef('solo')));
    expect(s.resolve(stable)).toEqual(makeRef('solo'));
    expect(() => s.resolve('#1')).toThrow(RefusedError);
  });
});
