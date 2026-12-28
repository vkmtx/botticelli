import { describe, expect, it } from 'vitest';
import type { Ref } from '../../src/core/types.js';
import { rank } from '../../src/pipeline/rank.js';

const ref = (key: string, extra: Partial<Ref> = {}): Ref => ({
  source: 'pinterest',
  key,
  imageUrl: `https://i.example/${key}.jpg`,
  ...extra,
});
const keys = (refs: Ref[]) => refs.map((r) => r.key);

describe('rank', () => {
  it('keeps the Source order when no ref has saves: origin and width do not count', () => {
    const refs = [
      ref('bare'),
      ref('narrow', { width: 500 }),
      ref('origin', { sourceDomain: 'behance.net' }),
      ref('wide', { width: 4000, sourceLink: 'https://dribbble.com/shots/1' }),
    ];
    expect(keys(rank(refs))).toEqual(['bare', 'narrow', 'origin', 'wide']);
  });

  it('known saves raise a ref, and the rest keep their order', () => {
    const refs = [ref('1'), ref('few', { saves: 5 }), ref('3'), ref('many', { saves: 5000 }), ref('none', { saves: 0 })];
    expect(keys(rank(refs))).toEqual(['many', 'few', '1', '3', 'none']);
  });

  it('low-res refs go last, however well saved or large the origin', () => {
    const refs = [
      ref('lo', { lowRes: true, saves: 9000, sourceDomain: 'behance.net' }),
      ref('a'),
      ref('lo2', { lowRes: true }),
      ref('b', { saves: 1 }),
      ref('c'),
    ];
    expect(keys(rank(refs))).toEqual(['b', 'a', 'c', 'lo', 'lo2']);
  });

  it('does not mutate the input', () => {
    const refs = [ref('1'), ref('2', { saves: 10 })];
    const copy = [...refs];
    rank(refs);
    expect(refs).toEqual(copy);
  });
});
