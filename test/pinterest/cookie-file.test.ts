// The cookie file of the optional login (ADR 0004). Every test uses a temporary folder, and no
// message may ever carry a cookie value.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/core/errors.js';
import { loadCookieFile, parseCookies } from '../../src/sources/pinterest/cookie-file.js';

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
