// The Pinterest Source's interactive login (ADR 0006, slice 2), offline: a fake login window hands
// over scripted browser cookies, a fake site confirms only the logged-in session, and `login()`
// saves the pinterest.com cookies to the cookie file the next call reads. No reply, path or error
// may carry a cookie value: the secrets below are asserted absent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import type { BrowserCookie } from '../../src/sources/pinterest/cookie-file.js';
import { readCookieFile } from '../../src/sources/pinterest/cookie-file.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import type { LaunchLoginBrowser } from '../../src/sources/pinterest/login-window.js';
import { type Candidate, DEFAULT_ENDPOINTS } from '../../src/sources/pinterest/registry.js';
import { img, json, resourceName, rr, tmpFile } from './helpers.js';

const LOGGED_IN = 'SECRET-LOGGED-IN';
const LOGGED_OUT = 'SECRET-LOGGED-OUT';
const CSRF = 'SECRET-CSRF';
const GOOGLE = 'SECRET-GOOGLE';
const ENV_VAR = 'BOTTICELLI_PINTEREST_COOKIE_FILE';
/** 2031-01-02T00:00:00Z, in seconds. */
const EXPIRES = Date.UTC(2031, 0, 2) / 1000;

const dirs: string[] = [];
function configDir(): { dir: string; file: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-interactive-'));
  dirs.push(root);
  const dir = path.join(root, 'botticelli');
  fs.mkdirSync(dir);
  return { dir, file: path.join(dir, 'pinterest.cookie') };
}

beforeEach(() => {
  vi.stubEnv(ENV_VAR, '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const cookie = (name: string, value: string, domain = '.pinterest.com', expires = EXPIRES): BrowserCookie => ({
  name,
  value,
  domain,
  path: '/',
  expires,
  httpOnly: true,
  secure: true,
});
const loggedOut = [cookie('_pinterest_sess', LOGGED_OUT), cookie('csrftoken', CSRF)];
const loggedIn = [
  cookie('_pinterest_sess', LOGGED_IN),
  cookie('csrftoken', CSRF),
  cookie('SID', GOOGLE, '.accounts.google.com'),
];

/** Pinterest's visual search answers 200 only to the logged-in session, 401 otherwise; other resources a feed. */
function site(refuseSearchWith?: string) {
  const probes: (string | null)[] = [];
  const searches: (string | null)[] = [];
  const transport: Transport = async (url, init) => {
    const sent = new Headers(init?.headers).get('cookie');
    const name = resourceName(url);
    if (name === 'VisualSearchFlashlightUnifiedResource') {
      probes.push(sent);
      return sent?.includes(LOGGED_IN)
        ? json(rr({ results: [] }))
        : json({ resource_response: { error: { message: 'nope', http_status: 401 } } }, 401);
    }
    if (name) searches.push(sent);
    if (refuseSearchWith && sent?.includes(refuseSearchWith))
      return json({ resource_response: { error: { message: 'nope', http_status: 401 } } }, 401);
    return json(rr({ results: [{ type: 'pin', id: '1', images: { orig: img('h1') } }] }));
  };
  return { transport, probes, searches };
}

/** A fake login window: each poll reads the next cookie list (the last one repeats). */
function window(script: BrowserCookie[][], o: { closeOnGoto?: boolean; launchError?: string } = {}) {
  const state = { launched: 0, closed: 0 };
  const launch: LaunchLoginBrowser = async () => {
    state.launched++;
    if (o.launchError) throw new Error(o.launchError);
    let i = 0;
    let onClose: (() => void) | undefined;
    return {
      async newContext() {
        return {
          async newPage() {
            return {
              async goto() {
                if (o.closeOnGoto) onClose?.();
              },
              on(_event: 'close', fn: () => void) {
                onClose = fn;
              },
            };
          },
          async cookies() {
            return script[Math.min(i++, script.length - 1)] ?? [];
          },
        };
      },
      on() {
        return undefined;
      },
      async close() {
        state.closed++;
      },
    };
  };
  return { launch, state };
}

const make = (
  transport: Transport,
  defaultCookieFile: string,
  launchLoginBrowser?: LaunchLoginBrowser,
  loginTimeoutMs = 200
) =>
  createPinterestSource({
    transport,
    registryFile: tmpFile(),
    defaultCookieFile,
    loginTimeoutMs,
    ...(launchLoginBrowser ? { launchLoginBrowser } : {}),
  });

const noSecrets = (text: string | undefined) => {
  for (const s of [LOGGED_IN, LOGGED_OUT, CSRF, GOOGLE, 'SECRET-']) expect(text ?? '').not.toContain(s);
};
const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as Error
  );

describe('login(): a confirmed login is saved', () => {
  it('writes a 0600 file readCookieFile accepts, names the path and expiry, and the next call uses it', async () => {
    const { file } = configDir();
    const s = site();
    const w = window([loggedIn]);
    const src = make(s.transport, file, w.launch);

    const reply = await src.login();
    expect(reply).toBe(
      `Logged in to Pinterest. The session is saved at ${file} (readable only by you) and expires on 2031-01-02.`
    );
    noSecrets(reply);
    noSecrets(file);
    expect(w.state.closed).toBe(1);

    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const read = await readCookieFile(file, 'default');
    expect(read!.jar.get('_pinterest_sess')).toBe(LOGGED_IN);
    expect(read!.expires?.toISOString().slice(0, 10)).toBe('2031-01-02');

    // no new Source: the next call sends the saved session
    await src.search('cats', { limit: 1 });
    expect(s.searches.at(-1)).toContain(`_pinterest_sess=${LOGGED_IN}`);
    expect(src.capabilities().visualSearch).toBe(true);
  });

  it('keeps only pinterest.com cookies in the file', async () => {
    const { file } = configDir();
    const src = make(site().transport, file, window([loggedIn]).launch);
    await src.login();
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('accounts.google.com');
    expect(text).not.toContain(GOOGLE);
    expect(text).toContain(LOGGED_IN);
  });

  it('writes the apex and www pinterest.com cookies; another Pinterest TLD and a look-alike are dropped', async () => {
    const { file } = configDir();
    const jar = [
      ...loggedIn,
      cookie('wwwonly', 'kept-www', 'www.pinterest.com'),
      cookie('fr', 'SECRET-FR', '.pinterest.fr'),
      cookie('tk', 'SECRET-TK', 'pinterest.tk'),
      cookie('evil', 'SECRET-EVIL', '.evil-pinterest.com'),
    ];
    const src = make(site().transport, file, window([jar]).launch);
    await src.login();
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain(`.pinterest.com\tTRUE\t/\tTRUE\t${EXPIRES}\t_pinterest_sess\t${LOGGED_IN}`);
    expect(text).toContain('www.pinterest.com\tFALSE\t/\tTRUE');
    expect(text).toContain('kept-www');
    for (const gone of ['pinterest.fr', 'pinterest.tk', 'evil-pinterest', 'SECRET-FR', 'SECRET-TK', 'SECRET-EVIL']) expect(text).not.toContain(gone);
  });

  it('a session cookie with no expiry: the reply says so', async () => {
    const { file } = configDir();
    const src = make(site().transport, file, window([[cookie('_pinterest_sess', LOGGED_IN, '.pinterest.com', -1)]]).launch);
    const reply = await src.login();
    expect(reply).toBe(`Logged in to Pinterest. The session is saved at ${file} (readable only by you) and has no expiry date.`);
  });

  it('with the env var set, the file is written there and the default path stays absent', async () => {
    const { file: defaultFile } = configDir();
    const { file: chosen } = configDir();
    vi.stubEnv(ENV_VAR, chosen);
    const s = site();
    const src = make(s.transport, defaultFile, window([loggedIn]).launch);
    const reply = await src.login();
    expect(reply).toContain(chosen);
    expect(fs.existsSync(chosen)).toBe(true);
    expect(fs.existsSync(defaultFile)).toBe(false);
    await src.search('cats', { limit: 1 });
    expect(s.searches.at(-1)).toContain(`_pinterest_sess=${LOGGED_IN}`);
  });

  it('replaces an older login and the next call uses the new one', async () => {
    const { file } = configDir();
    fs.writeFileSync(file, `_pinterest_sess=SECRET-OLD; csrftoken=${CSRF}`, { mode: 0o600 });
    const s = site();
    const src = make(s.transport, file, window([loggedIn]).launch);
    await src.search('cats', { limit: 1 });
    expect(s.searches.at(-1)).toContain('SECRET-OLD');
    await src.login();
    await src.search('dogs', { limit: 1 });
    expect(s.searches.at(-1)).toContain(`_pinterest_sess=${LOGGED_IN}`);
  });
});

describe('login(): only a confirmed session is saved', () => {
  it('a logged-out _pinterest_sess (probe 401) is not saved; the logged-in one that follows is', async () => {
    const { file } = configDir();
    const s = site();
    // polls once a second: room for the second poll
    const src = make(s.transport, file, window([loggedOut, loggedIn]).launch, 3000);
    await src.login();
    expect(s.probes).toHaveLength(2);
    expect(s.probes[0]).toContain(LOGGED_OUT);
    expect(s.probes[1]).toContain(LOGGED_IN);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain(LOGGED_IN);
    expect(text).not.toContain(LOGGED_OUT);
  });

  it('the probe never touches the session of the Source', async () => {
    const { file } = configDir();
    const s = site();
    const src = make(s.transport, file, window([loggedOut]).launch);
    await failure(src.login());
    await src.search('cats', { limit: 1 });
    expect(s.searches.at(-1)).toBeNull();
    expect(src.notice?.()).toBeUndefined();
  });

  it('a second login while the first runs is refused', async () => {
    const { file } = configDir();
    const w = window([loggedOut]);
    const src = make(site().transport, file, w.launch);
    const first = failure(src.login());
    const second = await failure(src.login());
    expect(second).toBeInstanceOf(RefusedError);
    expect(second!.message).toBe('A Pinterest login window is already open');
    expect(w.state.launched).toBe(1);
    expect((await first)!.message).toContain('timed out');
    // the first one is over: a new login may start
    await failure(src.login());
    expect(w.state.launched).toBe(2);
  });
});

/** Two visual search endpoints the registry knows: a first that may be stale, then the live one. */
const LIVE_VS = DEFAULT_ENDPOINTS.visual_search![0]!;
const STALE_VS: Candidate = { ...LIVE_VS, resource: 'VisualSearchStaleResource' };

/** `stale` answers the first endpoint; the live one confirms only the logged-in session (401 otherwise). */
function staleSite(stale: (sent: string | null) => Response | Promise<Response>) {
  const asked: { resource: string; sent: string | null }[] = [];
  const transport: Transport = async (url, init) => {
    const sent = new Headers(init?.headers).get('cookie');
    const resource = resourceName(url);
    if (resource === STALE_VS.resource) {
      asked.push({ resource, sent });
      return stale(sent);
    }
    if (resource === LIVE_VS.resource) {
      asked.push({ resource, sent });
      return sent?.includes(LOGGED_IN)
        ? json(rr({ results: [] }))
        : json({ resource_response: { error: { message: 'nope', http_status: 401 } } }, 401);
    }
    return json(rr({ results: [] }));
  };
  return { transport, asked };
}

const makeWith = (transport: Transport, file: string, registryFile: string, launch: LaunchLoginBrowser, loginTimeoutMs = 200) =>
  createPinterestSource({
    transport,
    registryFile,
    defaultCookieFile: file,
    loginTimeoutMs,
    endpoints: { ...DEFAULT_ENDPOINTS, visual_search: [STALE_VS, LIVE_VS] },
    launchLoginBrowser: launch,
  });

describe('login(): the call is cancelled', () => {
  const ABORTED = 'The Pinterest login was cancelled: the request was cancelled, so the window was closed. Nothing was saved.';

  it('an abort mid-wait closes the window, saves nothing, and releases the guard for the next login', async () => {
    const { dir, file } = configDir();
    const w = window([loggedOut]);
    const ok = window([loggedIn]);
    let useOk = false;
    const launch: LaunchLoginBrowser = () => (useOk ? ok.launch() : w.launch());
    const src = make(site().transport, file, launch, 60_000);
    const ac = new AbortController();
    const pending = failure(src.login({ signal: ac.signal }));
    await vi.waitFor(() => expect(w.state.launched).toBe(1));
    ac.abort();
    const err = await pending;
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toBe(ABORTED);
    expect(w.state.closed).toBeGreaterThanOrEqual(1);
    expect(fs.readdirSync(dir)).toEqual([]);
    // the guard is released: a second login is accepted and saves
    useOk = true;
    expect(await src.login()).toContain('Logged in to Pinterest');
    expect(ok.state.launched).toBe(1);
    expect(fs.readdirSync(dir)).toEqual(['pinterest.cookie']);
  });

  it('an already aborted signal launches no window and leaves an existing file unchanged', async () => {
    const { file } = configDir();
    const before = `_pinterest_sess=SECRET-OLD; csrftoken=${CSRF}`;
    fs.writeFileSync(file, before, { mode: 0o600 });
    const w = window([loggedIn]);
    const src = make(site().transport, file, w.launch);
    const ac = new AbortController();
    ac.abort();
    const err = await failure(src.login({ signal: ac.signal }));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toBe(ABORTED);
    expect(w.state.launched).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('an abort that lands after the login is confirmed but before the save saves nothing', async () => {
    const { dir, file } = configDir();
    const ac = new AbortController();
    const s = site();
    // the probe confirms, then the call is cancelled before login() writes
    const transport: Transport = async (url, init) => {
      const res = await s.transport(url, init);
      if (resourceName(url) === 'VisualSearchFlashlightUnifiedResource') ac.abort();
      return res;
    };
    const src = make(transport, file, window([loggedIn]).launch, 60_000);
    const err = await failure(src.login({ signal: ac.signal }));
    expect(err!.message).toBe(ABORTED);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('login(): the probe tells a refusal from a failure', () => {
  it('a stale first visual_search endpoint (404) falls through to the next; the login is saved and nothing is learned', async () => {
    const { file } = configDir();
    const reg = tmpFile();
    const s = staleSite(() => json({ resource_response: { error: { message: 'Resource not found', http_status: 404 } } }, 404));
    const reply = await makeWith(s.transport, file, reg, window([loggedIn]).launch).login();
    expect(reply).toContain('Logged in to Pinterest.');
    noSecrets(reply);
    expect(s.asked.map((a) => a.resource)).toEqual([STALE_VS.resource, LIVE_VS.resource]);
    expect(fs.readFileSync(file, 'utf8')).toContain(LOGGED_IN);
    // the probe never writes the registry (no promotion, no learned candidate)
    expect(fs.existsSync(reg)).toBe(false);
  });

  it('a stale first endpoint that throws (network) also falls through to the next', async () => {
    const { file } = configDir();
    const s = staleSite(() => {
      throw new Error(`ECONNRESET ${LOGGED_IN}`);
    });
    const reply = await makeWith(s.transport, file, tmpFile(), window([loggedIn]).launch).login();
    expect(reply).toContain('Logged in to Pinterest.');
  });

  it('a 401 from the first endpoint is a refusal: logged out, the next is not asked and the value is not probed again', async () => {
    const { file } = configDir();
    const s = staleSite(() => json({ resource_response: { error: { message: 'nope', http_status: 401 } } }, 401));
    const err = await failure(makeWith(s.transport, file, tmpFile(), window([loggedOut]).launch, 1500).login());
    expect(err!.message).toContain('timed out');
    expect(s.asked.map((a) => a.resource)).toEqual([STALE_VS.resource]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('a 403 inside a 200 resource_response is a refusal too', async () => {
    const { file } = configDir();
    const s = staleSite(() => json({ resource_response: { error: { message: 'nope', http_status: 403 } } }));
    const err = await failure(makeWith(s.transport, file, tmpFile(), window([loggedIn]).launch).login());
    expect(err!.message).toContain('timed out');
    expect(s.asked.map((a) => a.resource)).toEqual([STALE_VS.resource]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('every endpoint failing without a refusal cannot tell: nothing is saved, no cookie value in the error', async () => {
    const { file } = configDir();
    const asked: string[] = [];
    const transport: Transport = async (url) => {
      const resource = resourceName(url);
      if (resource.startsWith('VisualSearch')) asked.push(resource);
      return json({ resource_response: { error: { message: 'Resource not found', http_status: 404 } } }, 404);
    };
    const err = await failure(makeWith(transport, file, tmpFile(), window([loggedIn]).launch).login());
    expect(err!.message).toBe(
      'botticelli could not confirm the Pinterest login: Pinterest did not answer the check (its visual search endpoint may have changed). Nothing was saved. Run `health` to check the endpoints, then `login pinterest` again.'
    );
    noSecrets(err!.message);
    expect(asked.slice(0, 2)).toEqual([STALE_VS.resource, LIVE_VS.resource]);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('login(): a failed login saves nothing', () => {
  const cases = {
    cancelled: {
      launch: () => window([loggedOut], { closeOnGoto: true }).launch,
      message: 'The Pinterest login was cancelled: the window was closed before logging in. Nothing was saved.',
    },
    timeout: {
      launch: () => window([loggedOut]).launch,
      // the timeout of `make` is 200 ms: the message names it, not a fixed 5 minutes
      message: 'The Pinterest login timed out: no login within 1 second. Nothing was saved. Run `login pinterest` again.',
    },
    'no-browser': {
      launch: () => window([], { launchError: "Executable doesn't exist\nat /secret/path" }).launch,
      message:
        "No browser for the Pinterest login (Executable doesn't exist): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable. Or make the cookie file by hand (see the Login guide).",
    },
  };

  for (const [name, c] of Object.entries(cases)) {
    it(`${name}: refused with its message, an existing file byte-for-byte unchanged`, async () => {
      const { file } = configDir();
      const before = `_pinterest_sess=SECRET-OLD; csrftoken=${CSRF}`;
      fs.writeFileSync(file, before, { mode: 0o600 });
      const err = await failure(make(site().transport, file, c.launch()).login());
      expect(err).toBeInstanceOf(RefusedError);
      expect(err!.message).toBe(c.message);
      noSecrets(err!.message);
      expect(fs.readFileSync(file, 'utf8')).toBe(before);
      expect(fs.readdirSync(path.dirname(file))).toEqual(['pinterest.cookie']);
    });

    it(`${name}: no file is created when none was there`, async () => {
      const { dir, file } = configDir();
      const err = await failure(make(site().transport, file, c.launch()).login());
      expect(err).toBeInstanceOf(RefusedError);
      expect(fs.readdirSync(dir)).toEqual([]);
    });
  }

  it('no launcher (injected transport, none given): the no-browser reply points to BOTTICELLI_CHROME and the manual file', async () => {
    const { dir, file } = configDir();
    const err = await failure(make(site().transport, file).login());
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toContain('No browser for the Pinterest login');
    expect(err!.message).toContain('BOTTICELLI_CHROME');
    expect(err!.message).toContain('make the cookie file by hand');
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('the expiry notice', () => {
  it('after a 401 names `botticelli login pinterest`, with no cookie value', async () => {
    const { file } = configDir();
    fs.writeFileSync(file, `_pinterest_sess=SECRET-OLD; csrftoken=${CSRF}`, { mode: 0o600 });
    const src = make(site('SECRET-OLD').transport, file);
    await src.search('cats', { limit: 1 });
    const notice = src.notice!();
    expect(notice).toContain('`botticelli login pinterest`');
    expect(notice).not.toContain('until that command ships');
    expect(notice).toContain(file);
    noSecrets(notice);
  });
});
