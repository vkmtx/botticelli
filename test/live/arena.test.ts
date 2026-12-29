// Live canary against the real Are.na API and its image hosts. Run with `npm run test:live`.
// About 6 reads of the 30 a minute the API allows without a token.
import { describe, expect, it } from 'vitest';
import { decode } from '../../src/pipeline/index.js';
import { createArenaSource } from '../../src/sources/arena/index.js';

const CHANNEL = 'https://www.are.na/are-na-team/arena-influences';
const BLOCK = '9613792';
const arena = createArenaSource();

describe('arena (live)', () => {
  it('a channel gives its metadata and, in pieces through next, Refs that do not repeat', async () => {
    const first = await arena.collection!(CHANNEL, { limit: 30 });
    expect(first.collection).toMatchObject({ name: 'Arena Influences', url: CHANNEL });
    expect(first.refs).toHaveLength(30);
    const second = await arena.collection!(CHANNEL, { limit: 30, cursor: first.next });
    const all = [...first.refs, ...second.refs].map((r) => r.key);
    expect(all).toHaveLength(60);
    expect(new Set(all).size).toBe(60);
  });

  it('get returns the block', async () => {
    const ref = await arena.get!(`https://www.are.na/block/${BLOCK}`);
    expect(ref).toMatchObject({ key: BLOCK, id: BLOCK, width: 2121, height: 1268 });
  });

  it.each([
    ['thumb', 400],
    ['medium', 800],
    ['large', 1800],
  ] as const)('%s comes resized to %i px, in a format we decode', async (size, side) => {
    const { imageUrl } = await arena.get!(BLOCK);
    const image = await arena.fetchImage(imageUrl, size);
    expect(new URL(image.url).hostname).toBe('images.are.na');
    expect(decode(image.bytes, image.mimeType).width).toBe(side);
  });

  it('health passes, with search skipped', async () => {
    const { checks } = await arena.health!();
    expect(checks.map((c) => [c.capability, c.ok, Boolean(c.skipped)])).toEqual([
      ['collection', true, false],
      ['get', true, false],
      ['search', false, true],
    ]);
  });
});
