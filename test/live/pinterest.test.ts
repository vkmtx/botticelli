// Live canary against the real pinterest.com. Run with `npm run test:live`.
// The learned-endpoints registry goes to a temp file, never to ~/.config.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { Ref } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';

const PIN_ID = '1128714725389331478';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-live-'));
const pinterest = createPinterestSource({ registryFile: path.join(dir, 'endpoints.json') });

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('pinterest (live)', () => {
  it('search returns 30 refs and a second page through next', async () => {
    const first = await pinterest.search('minimal interior design', { limit: 30 });
    expect(first.refs.length).toBeGreaterThanOrEqual(30);
    expect(first.next).toBeTruthy();
    for (const r of first.refs) {
      expect(r.source).toBe('pinterest');
      expect(r.imageUrl).toMatch(/^https:\/\/[^/]*pinimg\.com\//);
    }

    const second = await pinterest.search('minimal interior design', { limit: 10, cursor: first.next });
    expect(second.refs.length).toBeGreaterThan(0);
    const seen = new Set(first.refs.map((r) => r.key));
    expect(second.refs.some((r) => !seen.has(r.key))).toBe(true);
  });

  it('related gives at least 10 refs for a known pin', async () => {
    const page = await pinterest.related!(PIN_ID, { limit: 10 });
    expect(page.refs.length).toBeGreaterThanOrEqual(10);
  });

  it('a board gives its metadata and at least 10 refs', async () => {
    const page = await pinterest.collection!('awsmd_com/app-design', { limit: 12 });
    expect(page.refs.length).toBeGreaterThanOrEqual(10);
    expect(page.collection.url).toBe('https://www.pinterest.com/awsmd_com/app-design/');
    expect(page.collection.name).toBeTruthy();
    expect(page.collection.owner).toBe('awsmd_com');
  });

  it('a board walked in pieces through next loses nothing', async () => {
    const pieces: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 3; i++) {
      const page = await pinterest.collection!('awsmd_com/app-design', { limit: 40, cursor });
      pieces.push(...page.refs.map((r) => r.key));
      cursor = page.next;
      expect(cursor).toBeTruthy();
    }
    expect(pieces).toHaveLength(120);
    expect(new Set(pieces).size).toBe(120);
  });

  it('get returns the pin', async () => {
    const ref = await pinterest.get!(`https://www.pinterest.com/pin/${PIN_ID}/`);
    expect(ref.id).toBe(PIN_ID);
    expect(ref.key).toBe(PIN_ID);
    expect(ref.pageUrl).toBe(`https://www.pinterest.com/pin/${PIN_ID}/`);
    expect(ref.imageUrl).toMatch(/^https:\/\/[^/]*pinimg\.com\//);
  });

  it('a real pin.it short link resolves to a pin', async (ctx) => {
    const short = 'https://pin.it/4kKj2mN';
    let ref: Ref;
    try {
      ref = await pinterest.get!(short);
    } catch (err) {
      // The link itself may have died; that is not a regression in the adapter.
      if (err instanceof RefusedError && /did not lead to a pin|redirects away/.test(err.message)) {
        ctx.skip(`${short} no longer resolves to a pin (${err.message}); pick a fresh short link`);
        return;
      }
      throw err;
    }
    expect(ref.id).toMatch(/^\d+$/);
    expect(ref.imageUrl).toMatch(/^https:\/\/[^/]*pinimg\.com\//);
  });

  it('a thumb comes back as image/jpeg', async () => {
    const page = await pinterest.related!(PIN_ID, { limit: 1 });
    const img = await pinterest.fetchImage(page.refs[0]!.imageUrl, 'thumb');
    expect(img.mimeType).toBe('image/jpeg');
    expect(img.bytes.byteLength).toBeGreaterThan(1000);
    // JPEG magic number
    expect([img.bytes[0], img.bytes[1]]).toEqual([0xff, 0xd8]);
  });
});
