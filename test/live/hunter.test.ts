// Live canary for the Hunter against the real pinterest.com. Run with `npm run test:live`.
// The search endpoint is pointed at a resource that does not exist; health() must find the real one
// through a real browser, learn it, and a later run with the Hunter off must use what was learned.
// The learned-endpoints file goes to a temp dir (left for the OS to clean).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { DEFAULT_ENDPOINTS } from '../../src/sources/pinterest/registry.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-live-hunter-'));
const registryFile = path.join(dir, 'endpoints.json');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('hunter (live)', () => {
  it('health() repairs a dead search endpoint, and the learned one works with the Hunter off', async (ctx) => {
    const source = createPinterestSource({
      registryFile,
      endpoints: { ...DEFAULT_ENDPOINTS, search: [{ ...DEFAULT_ENDPOINTS.search![0]!, resource: 'DeadSearchResource' }] },
    });

    const report = await source.health!();
    const search = report.checks.find((c) => c.capability === 'search')!;
    if (search.error?.includes('no browser for the Hunter')) return ctx.skip(search.error);

    expect(search.ok, search.error).toBe(true);
    expect(search.hunted).toBe(true);
    expect(search.recovered?.resource).toMatch(/Resource$/);

    const learned = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    expect(learned.search[0].resource).toBe(search.recovered!.resource);

    vi.stubEnv('BOTTICELLI_HUNTER', 'off');
    const again = createPinterestSource({ registryFile });
    const page = await again.search('poster', { limit: 5 });
    expect(page.refs.length).toBeGreaterThanOrEqual(1);
  }, 120_000);
});
