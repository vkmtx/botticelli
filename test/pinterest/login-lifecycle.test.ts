// The login's lifecycle (ADR 0006, slice 1), offline: the default cookie file turns the login on,
// a dropped login gives a notice until a changed file is read, and `logout()` deletes only that file.
// No message may carry a cookie value: the secrets below are asserted absent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import type { Transport } from '../../src/core/types.js';
import { createPinterestSource } from '../../src/sources/pinterest/index.js';
import { img, json, resourceName, rr, tmpFile } from './helpers.js';

const SESS = 'SECRET-SESSION-VALUE';
const SESS2 = 'SECRET-FRESH-SESSION';
const CSRF = 'SECRET-CSRF-VALUE';
const ENV_VAR = 'BOTTICELLI_PINTEREST_COOKIE_FILE';

const dirs: string[] = [];
/** A fresh config dir; `file` is where the default cookie file would live, not yet written. */
function configDir(): { dir: string; file: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-lifecycle-'));
  dirs.push(root);
  const dir = path.join(root, 'botticelli');
  fs.mkdirSync(dir);
  return { dir, file: path.join(dir, 'pinterest.cookie') };
}
function write(file: string, sess = SESS, mode = 0o600): string {
  fs.writeFileSync(file, `_pinterest_sess=${sess}; csrftoken=${CSRF}`);
  fs.chmodSync(file, mode);
  return file;
}

beforeEach(() => {
  vi.stubEnv(ENV_VAR, '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const pin = (id: string) => ({ type: 'pin', id, images: { orig: img(`h${id}`) } });
const feed = (ids: string[]) => json(rr({ results: ids.map(pin) }));
const refused = (status: number) => json({ resource_response: { error: { message: 'nope', http_status: status } } }, status);

/** Records the Cookie header of every resource call; `handler` answers it. */
function fake(handler: (cookie: string | null) => Response = () => feed(['1'])) {
  const cookies: (string | null)[] = [];
  const transport: Transport = async (url, init) => {
    const cookie = new Headers(init?.headers).get('cookie');
    if (resourceName(url)) cookies.push(cookie);
    return handler(cookie);
  };
  return { transport, cookies };
}

const make = (transport: Transport, defaultCookieFile: string, cookieFile?: string) =>
  createPinterestSource({ transport, registryFile: tmpFile(), defaultCookieFile, ...(cookieFile ? { cookieFile } : {}) });

const noSecrets = (text: string | undefined) => {
  for (const s of [SESS, SESS2, CSRF]) expect(text ?? '').not.toContain(s);
};

describe('the default cookie file', () => {
  it('the test run never points at the real one (vitest.config.ts env)', () => {
    const none = path.join(os.tmpdir(), 'botticelli-test-no-config');
    expect(process.env.XDG_CONFIG_HOME).toBe(none);
    expect(process.env.APPDATA).toBe(none);
    expect(fs.existsSync(none)).toBe(false);
  });

  it('present: the login is on, with no env var', async () => {
    const { file } = configDir();
    write(file);
    const f = fake();
    const src = make(f.transport, file);
    await src.prepare!();
    expect(src.capabilities().visualSearch).toBe(true);
    await src.search('cats', { limit: 1 });
    expect(f.cookies[0]).toContain(`_pinterest_sess=${SESS}`);
    expect(src.notice?.()).toBeUndefined();
  });

  it('missing: anonymous, no error, visualSearch off', async () => {
    const { file } = configDir();
    const f = fake();
    const src = make(f.transport, file);
    await src.prepare!();
    expect(src.capabilities().visualSearch).toBe(false);
    await expect(src.search('cats', { limit: 1 })).resolves.toBeDefined();
    expect(f.cookies[0]).toBeNull();
  });

  it('appears after the first call: read on the next call, no restart', async () => {
    const { file } = configDir();
    const f = fake();
    const src = make(f.transport, file);
    await src.search('cats', { limit: 1 });
    write(file);
    await src.search('cats', { limit: 1 });
    expect(f.cookies.at(-1)).toContain(`_pinterest_sess=${SESS}`);
    expect(src.capabilities().visualSearch).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('readable by others: refused, naming the file and chmod 600, with no value', async () => {
    const { file } = configDir();
    write(file, SESS, 0o644);
    const f = fake();
    const err = await make(f.transport, file)
      .search('cats')
      .then(
        () => undefined,
        (e: unknown) => e as Error
      );
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toContain('The Pinterest login file');
    expect(err!.message).toContain('chmod 600');
    expect(err!.message).toContain(file);
    noSecrets(err!.message);
    expect(f.cookies).toEqual([]);
  });

  it('the env var wins over a present default cookie file', async () => {
    const { file } = configDir();
    write(file, SESS);
    const other = configDir();
    vi.stubEnv(ENV_VAR, write(other.file, SESS2));
    const f = fake();
    await make(f.transport, file).search('cats', { limit: 1 });
    expect(f.cookies[0]).toContain(`_pinterest_sess=${SESS2}`);
    expect(f.cookies[0]).not.toContain(SESS);
  });

  it('logged out with no file: the visualSearch error points at the default cookie file', async () => {
    const { file } = configDir();
    const err = await make(fake().transport, file)
      .visualSearch!('123')
      .then(
        () => undefined,
        (e: unknown) => e as Error
      );
    expect(err!.message).toContain(file);
    expect(err!.message).toContain(ENV_VAR);
  });
});

describe('an expired login', () => {
  /** Pinterest refuses the first session and takes the fresh one. */
  const site = () => fake((cookie) => (cookie?.includes(SESS) ? refused(401) : feed(['1'])));

  it('gives a notice on every result until the file changes, never with a cookie value', async () => {
    const { file } = configDir();
    write(file, SESS);
    const f = site();
    const src = make(f.transport, file);
    expect(src.notice!()).toBeUndefined();

    await src.search('cats', { limit: 1 });
    const notice = src.notice!();
    expect(notice).toContain('login pinterest');
    expect(notice).toContain(file);
    noSecrets(notice);
    expect(src.capabilities().visualSearch).toBe(false);

    // unchanged file: stays anonymous, the notice repeats
    await src.search('dogs', { limit: 1 });
    expect(f.cookies.at(-1)).toBeNull();
    expect(src.notice!()).toBe(notice);

    // a fresh export at the same path: read on the next call
    write(file, SESS2);
    await src.search('birds', { limit: 1 });
    expect(f.cookies.at(-1)).toContain(`_pinterest_sess=${SESS2}`);
    expect(src.notice!()).toBeUndefined();
    expect(src.capabilities().visualSearch).toBe(true);
  });

  it('with the env var, the notice names that file and the visualSearch error carries the same advice', async () => {
    const { file } = configDir();
    vi.stubEnv(ENV_VAR, write(file, SESS));
    const src = make(site().transport, path.join(configDir().dir, 'unused.cookie'));
    await src.search('cats', { limit: 1 });
    expect(src.notice!()).toContain(file);
    const err = await src.visualSearch!('123').then(
      () => undefined,
      (e: unknown) => e as Error
    );
    expect(err!.message).toContain('login pinterest');
    noSecrets(err!.message);
  });
});

describe('logout()', () => {
  it('deletes exactly the default cookie file; the next call is anonymous, on the same Source', async () => {
    const { dir, file } = configDir();
    write(file);
    const sibling = path.join(dir, 'keep.txt');
    fs.writeFileSync(sibling, 'keep');
    const f = fake();
    const src = make(f.transport, file);
    await src.search('cats', { limit: 1 });
    expect(f.cookies[0]).toContain(SESS);

    const message = await src.logout!();
    expect(message).toContain('Logged out of Pinterest');
    expect(message).toContain(file);
    noSecrets(message);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(sibling, 'utf8')).toBe('keep');

    await src.search('dogs', { limit: 1 });
    expect(f.cookies.at(-1)).toBeNull();
    expect(src.notice!()).toBeUndefined();
    expect(src.capabilities().visualSearch).toBe(false);
  });

  it('after a drop: clears the notice', async () => {
    const { file } = configDir();
    write(file, SESS);
    const src = make(fake((c) => (c?.includes(SESS) ? refused(401) : feed(['1']))).transport, file);
    await src.search('cats', { limit: 1 });
    expect(src.notice!()).toBeDefined();
    await src.logout!();
    expect(src.notice!()).toBeUndefined();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('no file: says so and deletes nothing', async () => {
    const { dir, file } = configDir();
    const sibling = path.join(dir, 'keep.txt');
    fs.writeFileSync(sibling, 'keep');
    const message = await make(fake().transport, file).logout!();
    expect(message).toContain('Not logged in to Pinterest');
    expect(message).toContain(file);
    expect(fs.existsSync(sibling)).toBe(true);
  });

  it('with the env var set: deletes nothing and says how to log out', async () => {
    const { file: defaultFile } = configDir();
    write(defaultFile, SESS2);
    const { file: envFile } = configDir();
    vi.stubEnv(ENV_VAR, write(envFile, SESS));
    const f = fake();
    const src = make(f.transport, defaultFile);
    await src.search('cats', { limit: 1 });

    const message = await src.logout!();
    expect(message).toContain(ENV_VAR);
    expect(message).toContain('MCP config');
    expect(message).toContain(envFile);
    noSecrets(message);
    expect(fs.existsSync(envFile)).toBe(true);
    expect(fs.existsSync(defaultFile)).toBe(true);

    await src.search('dogs', { limit: 1 });
    expect(f.cookies.at(-1)).toContain(`_pinterest_sess=${SESS}`);
  });
});

describe('fix round 1: the login lifecycle across expiry, other processes and in-flight calls', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a Netscape session past its expiry: the 401 drop stays anonymous, every later call succeeds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = Date.UTC(2027, 0, 1);
    vi.setSystemTime(now);
    const exp = Math.floor(now / 1000) + 3600;
    const { file } = configDir();
    const line = (name: string, value: string) => `.pinterest.com\tTRUE\t/\tTRUE\t${exp}\t${name}\t${value}`;
    fs.writeFileSync(file, ['# Netscape HTTP Cookie File', line('_pinterest_sess', SESS), line('csrftoken', CSRF), ''].join('\n'));
    fs.chmodSync(file, 0o600);
    const f = fake((cookie) => (cookie?.includes(SESS) && Date.now() > exp * 1000 ? refused(401) : feed(['1'])));
    const src = make(f.transport, file);
    await src.search('cats', { limit: 1 });
    expect(f.cookies[0]).toContain(SESS);

    vi.setSystemTime(now + 2 * 3600 * 1000);
    await expect(src.search('dogs', { limit: 1 })).resolves.toBeDefined();
    expect(f.cookies.at(-1)).toBeNull();
    const notice = src.notice!();
    expect(notice).toContain('login pinterest');
    noSecrets(notice);

    await expect(src.search('birds', { limit: 1 })).resolves.toBeDefined();
    expect(f.cookies.at(-1)).toBeNull();
    expect(src.notice!()).toBe(notice);
  });

  it('a logout in another process (the CLI) makes the running Source anonymous on its next call', async () => {
    const { file } = configDir();
    write(file, SESS);
    const f = fake();
    const server = make(f.transport, file);
    await server.search('cats', { limit: 1 });
    expect(f.cookies.at(-1)).toContain(SESS);

    const cli = make(fake().transport, file);
    await cli.logout!();
    expect(fs.existsSync(file)).toBe(false);

    await server.search('dogs', { limit: 1 });
    expect(f.cookies.at(-1) ?? '').not.toContain('_pinterest_sess');
    expect((await server.health!()).login).toEqual({ loggedIn: false });
  });

  it('a 401 on a request that was in flight across logout() leaves no notice', async () => {
    const { file } = configDir();
    write(file, SESS);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const inFlight = new Promise<void>((r) => (entered = r));
    const transport: Transport = async (url, init) => {
      const cookie = new Headers(init?.headers).get('cookie');
      if (resourceName(url) && cookie?.includes(SESS)) {
        entered();
        await gate;
        return refused(401);
      }
      return feed(['1']);
    };
    const src = make(transport, file);
    const pending = src.search('cats', { limit: 1 });
    await inFlight;
    await src.logout!();
    release();
    await expect(pending).resolves.toBeDefined();
    expect(src.notice!()).toBeUndefined();
  });
});

describe('fix round 2: a refusal after a drop, and concurrent drops', () => {
  it.skipIf(process.platform === 'win32')('a file replaced after the drop and refused (0644) fails with chmod 600, also in health', async () => {
    const { file } = configDir();
    write(file, SESS);
    const f = fake((cookie) => (cookie?.includes(SESS) ? refused(401) : feed(['1'])));
    const src = make(f.transport, file);
    await src.search('cats', { limit: 1 });
    expect(src.notice!()).toBeDefined();

    write(file, SESS2, 0o644);
    const err = await src.search('dogs', { limit: 1 }).then(
      () => undefined,
      (e: unknown) => e as Error
    );
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toContain('chmod 600');
    noSecrets(err!.message);
    // the call failed, so no notice may claim it ran anonymously
    expect(src.notice!()).toBeUndefined();
    const { login } = await src.health!();
    expect(login?.warning).toContain('chmod 600');
    noSecrets(login?.warning);
  });

  it('two concurrent calls both refused: the next call does not send the dropped cookie again', async () => {
    const { file } = configDir();
    write(file, SESS);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let waiting = 0;
    let bothIn!: () => void;
    const both = new Promise<void>((r) => (bothIn = r));
    const f = fake();
    const transport: Transport = async (url, init) => {
      const cookie = new Headers(init?.headers).get('cookie');
      if (resourceName(url)) f.cookies.push(cookie);
      // capped: before the fix the two drops clear each other's stamp and the calls log in again and again
      if (resourceName(url) && cookie?.includes(SESS) && f.cookies.filter((c) => c?.includes(SESS)).length <= 6) {
        if (++waiting === 2) bothIn();
        await gate;
        return refused(401);
      }
      return feed(['1']);
    };
    const src = make(transport, file);
    const calls = [src.search('cats', { limit: 1 }), src.search('dogs', { limit: 1 })];
    await both;
    release();
    await Promise.all(calls);

    await src.search('birds', { limit: 1 });
    expect(f.cookies.filter((c) => c?.includes(SESS))).toHaveLength(2);
    expect(f.cookies.at(-1)).toBeNull();
    expect(src.notice!()).toBeDefined();
  });
});
