import { describe, expect, it } from 'vitest';
import type { Ref } from '../../src/core/types.js';
import { applyFilters, DEFAULT_BLOCKED_DOMAINS } from '../../src/pipeline/filters.js';

const ref = (key: string, extra: Partial<Ref> = {}): Ref => ({
  source: 'pinterest',
  key,
  imageUrl: `https://i.example/${key}.jpg`,
  ...extra,
});

describe('applyFilters', () => {
  it('keeps everything and preserves order with no options', () => {
    const refs = [ref('a'), ref('b'), ref('c')];
    const out = applyFilters(refs, {});
    expect(out.kept.map((r) => r.key)).toEqual(['a', 'b', 'c']);
    expect(out.dropped).toEqual([]);
  });

  it('drops under minWidth with a reason, and lets unknown widths through', () => {
    const small = ref('small', { width: 300, height: 300 });
    const big = ref('big', { width: 900, height: 900 });
    const unknown = ref('unknown');
    const out = applyFilters([small, big, unknown], { minWidth: 500 });
    expect(out.kept).toEqual([big, unknown]);
    expect(out.dropped).toEqual([{ ref: small, reason: 'min-width: 300 < 500' }]);
  });

  it('filters orientation; square is within ±10% of 1:1', () => {
    const portrait = ref('p', { width: 600, height: 900 });
    const landscape = ref('l', { width: 900, height: 600 });
    const square = ref('s', { width: 1000, height: 1080 });
    const nearlySquare = ref('s2', { width: 1100, height: 1000 });
    const unknown = ref('u', { width: 900 });
    const all = [portrait, landscape, square, nearlySquare, unknown];

    expect(applyFilters(all, { orientation: 'portrait' }).kept).toEqual([portrait, unknown]);
    expect(applyFilters(all, { orientation: 'landscape' }).kept).toEqual([landscape, unknown]);
    expect(applyFilters(all, { orientation: 'square' }).kept).toEqual([square, nearlySquare, unknown]);
    expect(applyFilters(all, { orientation: 'any' }).kept).toEqual(all);

    const out = applyFilters([landscape], { orientation: 'portrait' });
    expect(out.dropped).toEqual([{ ref: landscape, reason: 'orientation: landscape is not portrait' }]);
  });

  it('a ratio just outside ±10% is not square', () => {
    const wide = ref('w', { width: 1120, height: 1000 });
    expect(applyFilters([wide], { orientation: 'square' }).dropped[0]?.reason).toBe(
      'orientation: landscape is not square'
    );
  });

  it('excludes lowRes refs by default and only then', () => {
    const low = ref('low', { lowRes: true });
    const ok = ref('ok', { lowRes: false });
    expect(applyFilters([low, ok], {}).dropped).toEqual([{ ref: low, reason: 'low-res' }]);
    expect(applyFilters([low, ok], { excludeLowRes: false }).kept).toEqual([low, ok]);
  });

  it('filters by media: videos and images', () => {
    const image = ref('i');
    const video = ref('v', { video: { url: 'https://v.example/a.mp4' } });
    expect(applyFilters([image, video], { media: 'image' })).toEqual({
      kept: [image],
      dropped: [{ ref: video, reason: 'media: video, wanted image' }],
    });
    expect(applyFilters([image, video], { media: 'video' })).toEqual({
      kept: [video],
      dropped: [{ ref: image, reason: 'media: image, wanted video' }],
    });
    expect(applyFilters([image, video], { media: 'any' }).kept).toEqual([image, video]);
  });

  it('blocks stock and shop domains by suffix on sourceDomain or the host of sourceLink', () => {
    const etsy = ref('e', { sourceDomain: 'www.etsy.com' });
    const adobe = ref('a', { sourceLink: 'https://stock.adobe.com/images/x?y=1' });
    const sub = ref('s', { sourceLink: 'https://shop.gumroad.com/l/abc' });
    const lookalike = ref('l', { sourceDomain: 'notetsy.com' });
    const clean = ref('c', { sourceDomain: 'behance.net', sourceLink: 'https://behance.net/g/1' });
    const out = applyFilters([etsy, adobe, sub, lookalike, clean], {});
    expect(out.kept).toEqual([lookalike, clean]);
    expect(out.dropped.map((d) => d.reason)).toEqual([
      'blocked domain: etsy.com',
      'blocked domain: stock.adobe.com',
      'blocked domain: gumroad.com',
    ]);
  });

  it('blockDomains replaces the default list, and a bad sourceLink is ignored', () => {
    const etsy = ref('e', { sourceDomain: 'etsy.com' });
    const mine = ref('m', { sourceLink: 'https://spam.test/x' });
    const garbled = ref('g', { sourceLink: 'not a url' });
    const out = applyFilters([etsy, mine, garbled], { blockDomains: ['spam.test'] });
    expect(out.kept).toEqual([etsy, garbled]);
    expect(out.dropped).toEqual([{ ref: mine, reason: 'blocked domain: spam.test' }]);
  });

  it('exports the default blocked domains', () => {
    expect(DEFAULT_BLOCKED_DOMAINS).toEqual([
      'payhip.com',
      'etsy.com',
      'creativemarket.com',
      'envato.com',
      'gumroad.com',
      'templatemonster.com',
      'canva.com',
      'shutterstock.com',
      'istockphoto.com',
      'stock.adobe.com',
      'dreamstime.com',
      '123rf.com',
      'vecteezy.com',
      'freepik.com',
    ]);
  });

  it('reports the first failing reason and keeps drop order', () => {
    const a = ref('a', { sourceDomain: 'canva.com', lowRes: true });
    const b = ref('b', { lowRes: true });
    const out = applyFilters([a, b], {});
    expect(out.dropped.map((d) => [d.ref.key, d.reason])).toEqual([
      ['a', 'blocked domain: canva.com'],
      ['b', 'low-res'],
    ]);
  });
});
