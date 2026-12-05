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
/** The search endpoint points at a resource that does not exist: only a learned Candidate can answer. */
const endpoints = { ...DEFAULT_ENDPOINTS, search: [{ ...DEFAULT_ENDPOINTS.search![0]!, resource: 'DeadSearchResource' }] };
/** The query health() hunts with (pinterest.ts HEALTH_QUERY): it must not be persisted. */
const HUNTED_QUERY = 'poster';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('hunter (live)', () => {
  it('health() repairs a dead search endpoint, and the learned one works with the Hunter off', async (ctx) => {
    const source = createPinterestSource({ registryFile, endpoints });

    const report = await source.health!();
    const search = report.checks.find((c) => c.capability === 'search')!;
    if (search.error?.includes('no browser for the Hunter')) return ctx.skip(search.error);

    expect(search.ok, search.error).toBe(true);
    expect(search.hunted).toBe(true);
    expect(search.recovered?.resource).toMatch(/Resource$/);

    const learned = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    expect(learned.search[0].resource).toBe(search.recovered!.resource);
    const persisted = JSON.stringify(learned.search[0]);
    console.log(`learned search candidate: ${persisted}`);
    expect(persisted.toLowerCase()).not.toContain(HUNTED_QUERY);
    if (process.platform !== 'win32') expect(fs.statSync(registryFile).mode & 0o777).toBe(0o600);

    // Same dead bundled endpoint, Hunter off: only the learned Candidate can answer, for another query.
    vi.stubEnv('BOTTICELLI_HUNTER', 'off');
    const again = createPinterestSource({ registryFile, endpoints });
    const page = await again.search('brutalist chair', { limit: 5 });
    expect(page.refs.length).toBeGreaterThanOrEqual(1);
  }, 120_000);
});
