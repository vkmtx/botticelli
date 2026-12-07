// health(), offline: one small real request per Capability through a fake transport and a fake browser.
// A broken search is repaired during the check (the Hunter), and the report says so.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Transport } from '../../src/core/types.js';
import type { HuntBrowser, HuntResponse, LaunchBrowser } from '../../src/sources/pinterest/hunter.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { type Candidate, DEFAULT_ENDPOINTS } from '../../src/sources/pinterest/registry.js';
import { img, json, resourceName, rr, tmpFile } from './helpers.js';

const ORIGIN = 'https://www.pinterest.com';
const HANDLER = 'www/search/[scope].js';
const dead: Candidate = { ...DEFAULT_ENDPOINTS.search![0]!, resource: 'DeadSearchResource' };
const notFound = () => json({ resource_response: { error: { message: 'Not found' } } }, 404);
const pin = (id: string) => ({ type: 'pin', id, images: { orig: img(`h${id}`) } });
const boardData = { id: '555', name: 'App design', pin_count: 12, owner: { username: 'awsmd_com' } };

/** A site where everything works, except what `over` replaces (by resource name). */
function site(over: Record<string, () => Response> = {}) {
  const table: Record<string, () => Response> = {
    BaseSearchResource: () => json(rr({ results: [pin('111'), pin('112')] })),
    NewSearchResource: () => json(rr({ results: [pin('111'), pin('112')] })),
    PinResource: () => json(rr(pin('111'))),
    RelatedPinFeedResource: () => json(rr({ results: [pin('211')] })),
    VisualSearchFlashlightUnifiedResource: () => json(rr({ results: [pin('311')] })),
    BoardResource: () => json(rr(boardData)),
    BoardFeedResource: () => json(rr([pin('411'), pin('412')], '-end-')),
    ...over,
  };
  const calls: string[] = [];
  const urls: string[] = [];
  const transport: Transport = async (url) => {
    const name = resourceName(url);
    calls.push(name);
    urls.push(url);
    return table[name]?.() ?? notFound();
  };
  return { transport, calls, urls };
}

/** The request the real site sends for a search of `query`, the way the browser reports it. */
function sniffed(query: string): HuntResponse {
  const u = new URL(`${ORIGIN}/resource/NewSearchResource/get/`);
  u.searchParams.set('source_url', `/search/pins/?q=${encodeURIComponent(query)}&rs=typed`);
  u.searchParams.set('data', JSON.stringify({ options: { query, scope: 'pins', bookmarks: ['x'] }, context: {} }));
  const url = u.toString();
  return {
    url: () => url,
    text: async () => '{"resource_response":{"data":{"results":[{"images":{"orig":{"url":"https://i.pinimg.com/a.jpg"}}}]}}}',
    request: () => ({ url: () => url, headers: () => ({ 'x-pinterest-pws-handler': HANDLER }) }),
  };
}

function fakeBrowser() {
  const seen = { gotos: [] as string[] };
  const browser: HuntBrowser = {
    newContext: async () => ({
      addCookies: async () => {},
      newPage: async () => {
        const listeners: ((r: HuntResponse) => void)[] = [];
        return {
          on: (_event, fn) => {
            listeners.push(fn);
          },
          goto: async (url) => {
            seen.gotos.push(url);
            const q = new URL(url).searchParams.get('q') ?? '';
            for (const fn of listeners) fn(sniffed(q));
            return null;
          },
          waitForTimeout: async () => {},
          mouse: { wheel: async () => {} },
        };
      },
    }),
    close: async () => {},
  };
  const launchBrowser = vi.fn<LaunchBrowser>(async () => browser);
  return { seen, launchBrowser };
}

const dirs: string[] = [];
function cookieFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-health-'));
  dirs.push(dir);
  const file = path.join(dir, 'pinterest.cookie');
  fs.writeFileSync(file, '_pinterest_sess=SECRET-SESSION-VALUE; csrftoken=SECRET-CSRF-VALUE');
  fs.chmodSync(file, 0o600);
  return file;
}

beforeEach(() => {
  vi.stubEnv('BOTTICELLI_HUNTER', '');
  vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', '');
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const make = (transport: Transport, extra: Parameters<typeof createPinterestSource>[0] = {}) =>
  createPinterestSource({ transport, registryFile: tmpFile(), ...extra });

describe('health', () => {
  it('an all-ok report has five checks in order, visualSearch skipped when logged out, numeric ms', async () => {
    const t = site();
    const report = await make(t.transport).health!();

    expect(report.source).toBe('pinterest');
    expect(report.checks.map((c) => c.capability)).toEqual(['search', 'get', 'related', 'collection', 'visualSearch']);
    const [search, get, related, collection, visual] = report.checks;
    expect(search).toMatchObject({ ok: true, endpoint: 'BaseSearchResource' });
    expect(get).toMatchObject({ ok: true, endpoint: 'PinResource' });
    expect(related).toMatchObject({ ok: true, endpoint: 'RelatedPinFeedResource' });
    expect(collection).toMatchObject({ ok: true, endpoint: 'BoardFeedResource' });
    expect(visual).toMatchObject({ ok: false, skipped: 'needs a Pinterest login (a cookie file at the default path or BOTTICELLI_PINTEREST_COOKIE_FILE)', ms: 0 });
    for (const c of report.checks) expect(typeof c.ms).toBe('number');
    for (const c of [search, get, related, collection]) {
      expect(c).not.toHaveProperty('hunted');
      expect(c).not.toHaveProperty('error');
    }
    // get and related look at the first pin the search found
    const pinCall = t.urls.find((u) => resourceName(u) === 'PinResource')!;
    expect(JSON.parse(new URL(pinCall).searchParams.get('data')!).options.id).toBe('111');
  });

  it('with a login the visualSearch check runs', async () => {
    const t = site();
    const report = await make(t.transport, { cookieFile: cookieFile() }).health!();
    const visual = report.checks.find((c) => c.capability === 'visualSearch')!;
    expect(visual).toMatchObject({ ok: true, endpoint: 'VisualSearchFlashlightUnifiedResource' });
    expect(visual.skipped).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain('SECRET');
  });

  it('a pin id that is not numeric falls back to the known pin', async () => {
    const t = site({ BaseSearchResource: () => json(rr({ results: [{ type: 'pin', id: 'abc', images: { orig: img('x') } }] })) });
    await make(t.transport).health!();
    const pinCall = t.urls.find((u) => resourceName(u) === 'PinResource')!;
    expect(JSON.parse(new URL(pinCall).searchParams.get('data')!).options.id).toBe('1128714725389331478');
  });

  it('a dead search default is repaired during the check', async () => {
    const b = fakeBrowser();
    const t = site({ DeadSearchResource: notFound });
    const report = await make(t.transport, { endpoints: { ...DEFAULT_ENDPOINTS, search: [dead] }, launchBrowser: b.launchBrowser }).health!();
    const search = report.checks[0]!;
    expect(search).toMatchObject({ ok: true, hunted: true, recovered: { resource: 'NewSearchResource' }, endpoint: 'NewSearchResource' });
    expect(report.checks.slice(1, 4).every((c) => c.ok)).toBe(true);
    expect(b.launchBrowser).toHaveBeenCalledTimes(1);
  });

  it('a search that answers with no refs runs the hunt explicitly, then asks again', async () => {
    const b = fakeBrowser();
    const t = site({ BaseSearchResource: () => json(rr({ results: [] })) });
    const report = await make(t.transport, { launchBrowser: b.launchBrowser }).health!();
    expect(report.checks[0]).toMatchObject({ ok: true, hunted: true, recovered: { resource: 'NewSearchResource' } });
    expect(b.seen.gotos).toEqual([`${ORIGIN}/search/pins/?q=poster&rs=typed`]);
    expect(t.calls.filter((c) => c === 'NewSearchResource').length).toBeGreaterThan(0);
  });

  it('a search that answers with no refs and cannot be repaired is reported', async () => {
    const t = site({ BaseSearchResource: () => json(rr({ results: [] })) });
    const report = await make(t.transport).health!(); // no launcher: no Hunter
    expect(report.checks[0]).toMatchObject({ ok: false, error: 'answered with no refs' });
    expect(report.checks[0]).not.toHaveProperty('hunted');
  });

  it('BOTTICELLI_HUNTER=off: the broken search is reported, nothing is hunted, no browser starts', async () => {
    vi.stubEnv('BOTTICELLI_HUNTER', 'off');
    const b = fakeBrowser();
    const t = site();
    const report = await make(t.transport, { endpoints: { ...DEFAULT_ENDPOINTS, search: [dead] }, launchBrowser: b.launchBrowser }).health!();
    const search = report.checks[0]!;
    expect(search.ok).toBe(false);
    expect(search.error).toMatch(/DeadSearchResource: Not found/);
    expect(search).not.toHaveProperty('hunted');
    expect(search).not.toHaveProperty('recovered');
    expect(b.launchBrowser).not.toHaveBeenCalled();
  });

  it('never throws: a dead network gives failed checks with messages', async () => {
    const transport: Transport = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { message: 'getaddrinfo ENOTFOUND www.pinterest.com' } });
    };
    const report = await make(transport).health!();
    expect(report.checks).toHaveLength(5);
    for (const c of report.checks.slice(0, 4)) {
      expect(c.ok).toBe(false);
      expect(c.error).toBeTruthy();
    }
  });
});

// The login state in the report: where the login comes from and when it expires, never the cookie.
const DAY = 24 * 60 * 60;
/** A default cookie file in a fresh dir (Netscape format, `_pinterest_sess` expiring in `days`), or just its path. */
function defaultFile(days?: number, mode = 0o600): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-health-default-'));
  dirs.push(dir);
  const file = path.join(dir, 'pinterest.cookie');
  if (days === undefined) return file;
  const expiry = Math.floor(Date.now() / 1000) + days * DAY;
  const line = (name: string, value: string) => ['.pinterest.com', 'TRUE', '/', 'TRUE', String(expiry), name, value].join('\t');
  fs.writeFileSync(file, ['# Netscape HTTP Cookie File', line('_pinterest_sess', 'SECRET-SESSION-VALUE'), line('csrftoken', 'SECRET-CSRF-VALUE')].join('\n'));
  fs.chmodSync(file, mode);
  return file;
}
const dayOf = (days: number) => new Date((Math.floor(Date.now() / 1000) + days * DAY) * 1000).toISOString().slice(0, 10);
const noSecrets = (report: unknown) => {
  const text = JSON.stringify(report);
  expect(text).not.toContain('SECRET-SESSION-VALUE');
  expect(text).not.toContain('SECRET-CSRF-VALUE');
};

describe('health: the login state', () => {
  it('no cookie file: logged out, nothing else', async () => {
    const report = await make(site().transport, { defaultCookieFile: defaultFile() }).health!();
    expect(report.login).toEqual({ loggedIn: false });
  });

  it('a default cookie file expiring in 30 days: logged in, from default, its path and expiry, no warning', async () => {
    const file = defaultFile(30);
    const report = await make(site().transport, { defaultCookieFile: file }).health!();
    expect(report.login).toEqual({ loggedIn: true, from: 'default', file, expires: dayOf(30) });
    noSecrets(report);
  });

  it('expiring in 3 days: a warning names the date and the file', async () => {
    const file = defaultFile(3);
    const report = await make(site().transport, { defaultCookieFile: file }).health!();
    expect(report.login).toMatchObject({ loggedIn: true, from: 'default', file, expires: dayOf(3) });
    expect(report.login?.warning).toContain('less than 7 days');
    expect(report.login?.warning).toContain(dayOf(3));
    expect(report.login?.warning).toContain(file);
    noSecrets(report);
  });

  it('a file from the env var: from env', async () => {
    const file = cookieFile();
    vi.stubEnv('BOTTICELLI_PINTEREST_COOKIE_FILE', file);
    const report = await make(site().transport, { defaultCookieFile: defaultFile() }).health!();
    expect(report.login).toEqual({ loggedIn: true, from: 'env', file });
    noSecrets(report);
  });

  it.skipIf(process.platform === 'win32')('a refused (0644) default file: logged out, the refusal as the warning', async () => {
    const file = defaultFile(30, 0o644);
    const report = await make(site().transport, { defaultCookieFile: file }).health!();
    expect(report.login).toMatchObject({ loggedIn: false, from: 'default', file });
    expect(report.login?.warning).toContain('chmod 600');
    noSecrets(report);
  });

  it('a login the site refused: logged out, the expiry notice as the warning', async () => {
    const file = defaultFile(30);
    const refuse = () => json({ resource_response: { error: { message: 'nope', http_status: 401 } } }, 401);
    const report = await make(site({ BaseSearchResource: refuse }).transport, { defaultCookieFile: file }).health!();
    expect(report.login).toMatchObject({ loggedIn: false });
    expect(report.login?.warning).toContain('login pinterest');
    expect(report.login?.warning).toContain(file);
    noSecrets(report);
  });
});
