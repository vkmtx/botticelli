import { describe, expect, it } from 'vitest';
import type { Ref } from '../../src/core/types.js';
import { rank, score } from '../../src/pipeline/rank.js';

const ref = (key: string, extra: Partial<Ref> = {}): Ref => ({
  source: 'pinterest',
  key,
  imageUrl: `https://i.example/${key}.jpg`,
  ...extra,
});

describe('rank', () => {
  it('puts refs with a known origin first, and low-res last', () => {
    const bare = ref('bare');
    const origin = ref('origin', { sourceDomain: 'behance.net' });
    const link = ref('link', { sourceLink: 'https://dribbble.com/shots/1' });
    const low = ref('low', { lowRes: true });
    expect(rank([bare, low, origin, link]).map((r) => r.key)).toEqual(['origin', 'link', 'bare', 'low']);
  });

  it('saves add log10(saves + 1)', () => {
    expect(score(ref('a', { saves: 99 })) - score(ref('b'))).toBeCloseTo(2, 10);
    expect(rank([ref('few', { saves: 5 }), ref('many', { saves: 5000 })]).map((r) => r.key)).toEqual(['many', 'few']);
  });

  it('resolution adds min(width, 1600) / 1600', () => {
    expect(score(ref('a', { width: 800 })) - score(ref('b'))).toBeCloseTo(0.5, 10);
    expect(score(ref('a', { width: 5000 })) - score(ref('b'))).toBeCloseTo(1, 10);
  });

  it('is stable: ties keep the input order, and the input is not mutated', () => {
    const refs = [ref('1'), ref('2'), ref('3', { saves: 10 }), ref('4')];
    const copy = [...refs];
    expect(rank(refs).map((r) => r.key)).toEqual(['3', '1', '2', '4']);
    expect(refs).toEqual(copy);
  });

  it('a low-res ref ranks under a bare one even when it has an origin', () => {
    const lowWithOrigin = ref('lo', { lowRes: true, sourceDomain: 'behance.net' });
    const bare = ref('bare');
    expect(score(lowWithOrigin)).toBeLessThan(score(bare));
  });
});
