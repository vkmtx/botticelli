// Writing the cookie file of a login (ADR 0006): only pinterest.com cookies, atomically, at 0600,
// never through a symlink, and no cookie value in any error. Every test uses a temporary folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import {
  type BrowserCookie,
  netscapeOf,
  readCookieFile,
  writeCookieFile,
} from '../../src/sources/pinterest/cookie-file.js';

const SESS = 'SECRET-SESSION-VALUE';
const CSRF = 'SECRET-CSRF-VALUE';
const EXPIRES = Math.floor(Date.now() / 1000) + 86_400 * 30 + 0.75; // playwright reports fractional seconds

const cookie = (domain: string, name: string, value: string, extra: Partial<BrowserCookie> = {}): BrowserCookie => ({
  name,
  value,
  domain,
  path: '/',
  expires: EXPIRES,
  httpOnly: false,
  secure: true,
  ...extra,
});

const loginCookies = (): BrowserCookie[] => [
  cookie('.pinterest.com', '_pinterest_sess', SESS, { httpOnly: true }),
  cookie('www.pinterest.com', 'csrftoken', CSRF, { expires: -1, secure: false }),
];

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-cookie-write-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const tmpLeft = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
const posix = process.platform !== 'win32';

describe('netscapeOf', () => {
  it('writes a Netscape file with HttpOnly, include-subdomains, secure and expiry columns', () => {
    const text = netscapeOf(loginCookies());
    expect(text).toBe(
      [
        '# Netscape HTTP Cookie File',
        `#HttpOnly_.pinterest.com\tTRUE\t/\tTRUE\t${Math.floor(EXPIRES)}\t_pinterest_sess\t${SESS}`,
        `www.pinterest.com\tFALSE\t/\tFALSE\t0\tcsrftoken\t${CSRF}`,
        '',
      ].join('\n')
    );
  });

  it('drops cookies of other domains and invalid names or values', () => {
    const text = netscapeOf([
      ...loginCookies(),
      cookie('evil-pinterest.com', 'evil', 'SECRET-EVIL'),
      cookie('.pinimg.com', 'img', 'SECRET-PINIMG'),
      cookie('accounts.google.com', 'SID', 'SECRET-GOOGLE'),
      cookie('.pinterest.com', 'semi', 'SECRET-A;B'),
      cookie('.pinterest.com', 'bad name', 'SECRET-BADNAME'),
      cookie('.pinterest.com', 'tab', 'SECRET-\tTAB'),
    ]);
    expect(text).not.toContain('SECRET-EVIL');
    expect(text).not.toContain('SECRET-PINIMG');
    expect(text).not.toContain('SECRET-GOOGLE');
    expect(text).not.toContain('SECRET-A;B');
    expect(text).not.toContain('SECRET-BADNAME');
    expect(text).not.toContain('SECRET-\tTAB');
    expect(text.trimEnd().split('\n')).toHaveLength(3);
  });
});

describe('writeCookieFile', () => {
  it('happy: the written file reads back as the pinterest jar with the _pinterest_sess expiry, creating a missing parent', async () => {
    const file = path.join(tempDir(), 'botticelli', 'nested', 'pinterest.cookie');
    await writeCookieFile(file, netscapeOf([...loginCookies(), cookie('accounts.google.com', 'SID', 'SECRET-GOOGLE')]));
    const login = await readCookieFile(file, 'default');
    expect(login).toBeDefined();
    expect([...login!.jar]).toEqual([
      ['_pinterest_sess', SESS],
      ['csrftoken', CSRF],
    ]);
    expect(login!.expires?.getTime()).toBe(Math.floor(EXPIRES) * 1000);
    if (posix) {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    }
  });

  it('third-party input: a symlink at the path is replaced by a regular file, its target untouched', async () => {
    const dir = tempDir();
    const target = path.join(tempDir(), 'victim.txt');
    fs.writeFileSync(target, 'ORIGINAL');
    const file = path.join(dir, 'pinterest.cookie');
    fs.symlinkSync(target, file);
    await writeCookieFile(file, netscapeOf(loginCookies()));
    expect(fs.readFileSync(target, 'utf8')).toBe('ORIGINAL');
    expect(fs.lstatSync(file).isFile()).toBe(true);
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toContain(SESS);
  });

  it.skipIf(!posix)('check-to-use: an existing 0644 file is replaced by a 0600 file and no temp file is left', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'pinterest.cookie');
    fs.writeFileSync(file, 'OLD');
    fs.chmodSync(file, 0o644);
    const umask = process.umask(0o000); // a permissive umask must not widen the file
    try {
      await writeCookieFile(file, netscapeOf(loginCookies()));
    } finally {
      process.umask(umask);
    }
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, 'utf8')).toContain(SESS);
    expect(tmpLeft(dir)).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual(['pinterest.cookie']);
  });

  it('deletion: a failed write leaves no temp file, deletes nothing else, and its error carries no cookie value', async () => {
    const dir = tempDir();
    const blocker = path.join(dir, 'not-a-dir');
    fs.writeFileSync(blocker, 'KEEP');
    fs.writeFileSync(path.join(dir, 'other.txt'), 'KEEP TOO');
    const file = path.join(blocker, 'pinterest.cookie');
    const err = await writeCookieFile(file, netscapeOf(loginCookies())).then(
      () => undefined,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(RefusedError);
    const message = (err as Error).message;
    expect(message).toContain(file);
    expect(message).toMatch(/\(E[A-Z]+\)$/);
    expect(message).not.toContain('SECRET-');
    expect(String((err as Error).stack)).not.toContain('SECRET-');
    expect(fs.readdirSync(dir).sort()).toEqual(['not-a-dir', 'other.txt']);
    expect(fs.readFileSync(blocker, 'utf8')).toBe('KEEP');
    expect(tmpLeft(dir)).toEqual([]);
  });

  it('deletion: a rename that fails removes its own temp file and leaves the target in place', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'pinterest.cookie');
    fs.mkdirSync(file); // rename onto a directory fails after the temp file is written
    fs.writeFileSync(path.join(file, 'inside'), 'KEEP');
    const err = await writeCookieFile(file, netscapeOf(loginCookies())).then(
      () => undefined,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(RefusedError);
    expect((err as Error).message).not.toContain('SECRET-');
    expect(tmpLeft(dir)).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual(['pinterest.cookie']);
    expect(fs.readFileSync(path.join(file, 'inside'), 'utf8')).toBe('KEEP');
  });
});
