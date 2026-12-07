// The cookie file of the optional login (ADR 0004). Every test uses a temporary folder, and no
// message may ever carry a cookie value.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import {
  defaultCookieFile,
  loadCookieFile,
  parseCookies,
  readCookieFile,
  removeCookieFile,
} from '../../src/sources/pinterest/cookie-file.js';

const NOW = Date.UTC(2026, 11, 5) / 1000; // seconds
const FUTURE = NOW + 86_400 * 30;
const PAST = NOW - 86_400;

const line = (domain: string, name: string, value: string, expires = FUTURE, httpOnly = false) =>
  `${httpOnly ? '#HttpOnly_' : ''}${domain}\tTRUE\t/\tTRUE\t${expires}\t${name}\t${value}`;

const netscape = (...lines: string[]) => ['# Netscape HTTP Cookie File', '# a comment', '', ...lines].join('\n');

const dirs: string[] = [];
function write(content: string, mode = 0o600): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-cookie-'));
  dirs.push(dir);
  const file = path.join(dir, 'pinterest.cookie');
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode);
  return file;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const refusal = async (file: string): Promise<RefusedError> => {
  const err = await loadCookieFile(file).then(
    () => undefined,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(RefusedError);
  return err as RefusedError;
};

describe('parseCookies', () => {
  it('reads a Netscape cookies.txt, HttpOnly lines included, comments skipped', () => {
    const text = netscape(
      line('.pinterest.com', '_pinterest_sess', 'SESS-VALUE', FUTURE, true),
      line('.pinterest.com', 'csrftoken', 'CSRF-VALUE')
    );
    expect([...parseCookies(text, NOW * 1000)]).toEqual([
      ['_pinterest_sess', 'SESS-VALUE'],
      ['csrftoken', 'CSRF-VALUE'],
    ]);
  });

  it('keeps pinterest.com, its subdomains and regional domains, and drops every other domain', () => {
    const text = netscape(
      line('.pinterest.com', 'a', '1'),
      line('www.pinterest.com', 'b', '2'),
      line('.pinterest.fr', 'c', '3'),
      line('.pinterest.co.uk', 'd', '4'),
      line('.example.com', 'e', '5'),
      line('.notpinterest.com', 'f', '6'),
      line('.pinterest.com.evil.test', 'g', '7')
    );
    expect([...parseCookies(text, NOW * 1000).keys()]).toEqual(['a', 'b', 'c', 'd']);
  });

  it('drops expired cookies, keeps session cookies (expiry 0)', () => {
    const text = netscape(line('.pinterest.com', 'old', '1', PAST), line('.pinterest.com', 'session', '2', 0), line('.pinterest.com', 'new', '3'));
    expect([...parseCookies(text, NOW * 1000).keys()]).toEqual(['session', 'new']);
  });

  it('on a name in two domains, the one the www host receives wins', () => {
    const text = netscape(line('.pinterest.com', 'k', 'apex'), line('br.pinterest.com', 'k', 'regional'));
    expect(parseCookies(text, NOW * 1000).get('k')).toBe('apex');
    const reversed = netscape(line('br.pinterest.com', 'k', 'regional'), line('.pinterest.com', 'k', 'apex'));
    expect(parseCookies(reversed, NOW * 1000).get('k')).toBe('apex');
  });

  it('reads one Cookie header line, with or without the Cookie: prefix', () => {
    for (const text of ['a=1; b=two=2; c=3', 'Cookie: a=1; b=two=2; c=3\n', 'cookie:a=1;b=two=2; c=3']) {
      expect([...parseCookies(text, NOW * 1000)]).toEqual([
        ['a', '1'],
        ['b', 'two=2'],
        ['c', '3'],
      ]);
    }
  });

  it('drops a cookie whose name or value is not safe in a header', () => {
    const text = 'good=1; bad name=2; evil=x\u0001y; café=3';
    expect([...parseCookies(text, NOW * 1000).keys()]).toEqual(['good']);
  });
});

describe('loadCookieFile', () => {
  it('loads both formats from disk', async () => {
    const a = await loadCookieFile(write(netscape(line('.pinterest.com', '_pinterest_sess', 'S1', FUTURE, true))));
    expect(a.get('_pinterest_sess')).toBe('S1');
    const b = await loadCookieFile(write('Cookie: _pinterest_sess=S2; csrftoken=T2\n'));
    expect([...b]).toEqual([
      ['_pinterest_sess', 'S2'],
      ['csrftoken', 'T2'],
    ]);
  });

  it('refuses a missing file, naming the variable and the path', async () => {
    const file = path.join(os.tmpdir(), 'botticelli-no-such-cookie-file');
    const err = await refusal(file);
    expect(err.message).toContain('BOTTICELLI_PINTEREST_COOKIE_FILE');
    expect(err.message).toContain(file);
  });

  it('refuses a directory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-cookie-'));
    dirs.push(dir);
    expect((await refusal(dir)).message).toContain(dir);
  });

  it.skipIf(process.platform === 'win32')('refuses a file that group or others can read, and says chmod 600', async () => {
    for (const mode of [0o644, 0o640, 0o604, 0o660]) {
      const file = write(netscape(line('.pinterest.com', '_pinterest_sess', 'SECRET-SESS')), mode);
      const err = await refusal(file);
      expect(err.message).toContain(`chmod 600 ${file}`);
      expect(err.message).toContain('BOTTICELLI_PINTEREST_COOKIE_FILE');
      expect(err.message).not.toContain('SECRET-SESS');
    }
  });

  it('refuses a file over 64 KB', async () => {
    const file = write(`_pinterest_sess=SECRET-SESS; pad=${'x'.repeat(64 * 1024)}`);
    const err = await refusal(file);
    expect(err.message).toMatch(/64 KB/);
    expect(err.message).not.toContain('SECRET-SESS');
  });

  it('refuses a file with no _pinterest_sess cookie', async () => {
    const file = write(netscape(line('.pinterest.com', 'csrftoken', 'SECRET-CSRF'), line('.example.com', '_pinterest_sess', 'SECRET-OTHER')));
    const err = await refusal(file);
    expect(err.message).toContain('_pinterest_sess');
    expect(err.message).toContain(file);
    expect(err.message).not.toContain('SECRET');
  });

  it('refuses a file whose _pinterest_sess has expired', async () => {
    const err = await refusal(write(netscape(line('.pinterest.com', '_pinterest_sess', 'SECRET-OLD', PAST))));
    expect(err.message).not.toContain('SECRET-OLD');
  });

  it('refuses an empty file', async () => {
    expect((await refusal(write(''))).message).toContain('_pinterest_sess');
  });
});

describe('defaultCookieFile', () => {
  it('uses XDG_CONFIG_HOME when it is absolute, else ~/.config', () => {
    expect(defaultCookieFile({ XDG_CONFIG_HOME: '/x' }, 'linux', '/h')).toBe(path.join('/x', 'botticelli', 'pinterest.cookie'));
    expect(defaultCookieFile({}, 'darwin', '/h')).toBe(path.join('/h', '.config', 'botticelli', 'pinterest.cookie'));
  });

  it('ignores a relative XDG_CONFIG_HOME', () => {
    expect(defaultCookieFile({ XDG_CONFIG_HOME: 'rel/dir' }, 'linux', '/h')).toBe(path.join('/h', '.config', 'botticelli', 'pinterest.cookie'));
  });

  it('on Windows uses APPDATA, else the home Roaming folder', () => {
    expect(defaultCookieFile({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')).toBe(
      'C:\\Users\\u\\AppData\\Roaming\\botticelli\\pinterest.cookie'
    );
    expect(defaultCookieFile({}, 'win32', 'C:\\Users\\u')).toBe('C:\\Users\\u\\AppData\\Roaming\\botticelli\\pinterest.cookie');
  });
});

describe('readCookieFile', () => {
  const missing = path.join(os.tmpdir(), 'botticelli-no-such-cookie-file');
  const soon = Math.floor(Date.now() / 1000) + 86_400 * 10;

  it('a missing default file is no login, not an error', async () => {
    expect(await readCookieFile(missing, 'default')).toBeUndefined();
  });

  it('a missing env file is refused, naming the variable', async () => {
    await expect(readCookieFile(missing, 'env')).rejects.toThrow('BOTTICELLI_PINTEREST_COOKIE_FILE');
    await expect(readCookieFile(missing, 'env')).rejects.toBeInstanceOf(RefusedError);
  });

  it.skipIf(process.platform === 'win32')('refuses a default file others can read, naming the login file and chmod 600', async () => {
    const file = write(netscape(line('.pinterest.com', '_pinterest_sess', 'SECRET-SESS', soon)), 0o644);
    const err = await readCookieFile(file, 'default').then(
      () => undefined,
      (e: unknown) => e as Error
    );
    expect(err).toBeInstanceOf(RefusedError);
    expect(err!.message).toContain(`The Pinterest login file ${file}`);
    expect(err!.message).toContain(`chmod 600 ${file}`);
    expect(err!.message).not.toContain('BOTTICELLI_PINTEREST_COOKIE_FILE');
    expect(err!.message).not.toContain('SECRET-SESS');
  });

  it('reports the expiry of _pinterest_sess from a Netscape file', async () => {
    const file = write(
      netscape(line('.pinterest.com', '_pinterest_sess', 'S1', soon, true), line('.pinterest.com', 'csrftoken', 'T1', soon + 99))
    );
    const read = await readCookieFile(file, 'default');
    expect(read?.jar.get('_pinterest_sess')).toBe('S1');
    expect(read?.expires?.getTime()).toBe(soon * 1000);
  });

  it('follows the kept entry: a www session cookie with expiry 0 has no expiry', async () => {
    const file = write(netscape(line('br.pinterest.com', '_pinterest_sess', 'R', soon), line('.pinterest.com', '_pinterest_sess', 'W', 0)));
    const read = await readCookieFile(file, 'default');
    expect(read?.jar.get('_pinterest_sess')).toBe('W');
    expect(read?.expires).toBeUndefined();
  });

  it('a header-line file has no expiry', async () => {
    const read = await readCookieFile(write('Cookie: _pinterest_sess=S2; csrftoken=T2\n'), 'env');
    expect(read?.jar.get('_pinterest_sess')).toBe('S2');
    expect(read?.expires).toBeUndefined();
  });

  it('the stamp changes when the content changes, and never carries a cookie value', async () => {
    const file = write('Cookie: _pinterest_sess=SECRET-A\n');
    const a = await readCookieFile(file, 'default');
    expect(await readCookieFile(file, 'default')).toMatchObject({ stamp: a!.stamp });
    fs.writeFileSync(file, 'Cookie: _pinterest_sess=SECRET-B\n');
    const b = await readCookieFile(file, 'default');
    expect(b!.stamp).not.toBe(a!.stamp);
    expect(a!.stamp).not.toContain('SECRET');
  });
});

describe('removeCookieFile', () => {
  const tmp = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-cookie-'));
    dirs.push(dir);
    return dir;
  };

  it('unlinks exactly the path given; a sibling survives; a second call returns false', async () => {
    const dir = tmp();
    const file = path.join(dir, 'pinterest.cookie');
    const sibling = path.join(dir, 'other.txt');
    fs.writeFileSync(file, 'x', { mode: 0o600 });
    fs.writeFileSync(sibling, 'y');
    expect(await removeCookieFile(file)).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(sibling)).toBe(true);
    expect(await removeCookieFile(file)).toBe(false);
  });

  it('a missing file returns false', async () => {
    expect(await removeCookieFile(path.join(tmp(), 'nothing.cookie'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('removes a symlink, not its target', async () => {
    const dir = tmp();
    const target = path.join(dir, 'target.txt');
    const link = path.join(dir, 'pinterest.cookie');
    fs.writeFileSync(target, 'keep me');
    fs.symlinkSync(target, link);
    expect(await removeCookieFile(link)).toBe(true);
    expect(fs.existsSync(link)).toBe(false);
    expect(fs.readFileSync(target, 'utf8')).toBe('keep me');
  });

  it('refuses a directory and leaves it in place', async () => {
    const dir = tmp();
    const sub = path.join(dir, 'pinterest.cookie');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'inside.txt'), 'z');
    await expect(removeCookieFile(sub)).rejects.toBeInstanceOf(RefusedError);
    await expect(removeCookieFile(sub)).rejects.toThrow('nothing was deleted');
    expect(fs.existsSync(path.join(sub, 'inside.txt'))).toBe(true);
  });
});
