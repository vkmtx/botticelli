// The cookie file of the optional login (ADR 0004). The user makes it outside any chat; it is
// read on the first call (again after a refusal), refused unless only the owner can read it, and its contents never leave this
// module: every message below names the variable and the path, never a cookie.
import { createHash } from 'node:crypto';
import { lstat, open, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RefusedError } from '../../core/errors.js';

const ENV_VAR = 'BOTTICELLI_PINTEREST_COOKIE_FILE';
const SESSION_COOKIE = '_pinterest_sess';
const MAX_BYTES = 64 * 1024;

/** pinterest.com, its subdomains, and the regional domains (pinterest.fr, pinterest.co.uk, pinterest.com.mx…). */
const PINTEREST_HOST = /^(?:[a-z0-9-]+\.)*pinterest\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/;
export const isPinterestHost = (host: string): boolean => PINTEREST_HOST.test(host);

// RFC 6265 token for the name; printable ASCII without space, quote, comma, semicolon or backslash for the value.
const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const VALUE = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$|^"[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*"$/;

/** Domains the www host receives the cookie from; they win over regional copies of the same name. */
const WWW_DOMAINS = new Set(['pinterest.com', 'www.pinterest.com']);

/**
 * `expiries`, when given, is filled with name → expiry seconds of each kept entry that has one
 * (expiry > 0); a name whose kept entry is a session cookie (expiry 0) has none.
 */
function netscape(text: string, nowSeconds: number, expiries?: Map<string, number>): Map<string, string> {
  const jar = new Map<string, string>();
  const rank = new Map<string, number>();
  for (const raw of text.split(/\r?\n/)) {
    const entry = raw.startsWith('#HttpOnly_') ? raw.slice('#HttpOnly_'.length) : raw;
    if (entry === '' || entry.startsWith('#')) continue;
    const fields = entry.split('\t');
    if (fields.length < 7) continue;
    const domain = fields[0]!.trim().replace(/^\./, '').toLowerCase();
    if (!isPinterestHost(domain)) continue;
    const expires = Number(fields[4]);
    if (Number.isFinite(expires) && expires > 0 && expires <= nowSeconds) continue;
    const name = fields[5]!;
    const value = fields.slice(6).join('\t').trim();
    if (!NAME.test(name) || !VALUE.test(value)) continue;
    const score = WWW_DOMAINS.has(domain) ? 2 : 1;
    if (score >= (rank.get(name) ?? 0)) {
      jar.set(name, value);
      rank.set(name, score);
      if (Number.isFinite(expires) && expires > 0) expiries?.set(name, expires);
      else expiries?.delete(name);
    }
  }
  return jar;
}

function header(text: string): Map<string, string> {
  const jar = new Map<string, string>();
  const body = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .join(';')
    .replace(/^cookie:/i, '');
  for (const pair of body.split(';')) {
    const eq = pair.indexOf('=');
    if (eq < 1) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (NAME.test(name) && VALUE.test(value)) jar.set(name, value);
  }
  return jar;
}

/** Cookie name → value from either format, auto-detected: a Netscape cookies.txt or one Cookie header line. */
export function parseCookies(text: string, nowMs = Date.now()): Map<string, string> {
  return parse(text, nowMs);
}

function parse(text: string, nowMs: number, expiries?: Map<string, number>): Map<string, string> {
  const clean = text.replace(/^\uFEFF/, '');
  const tabbed = clean.split(/\r?\n/).some((l) => (l.startsWith('#HttpOnly_') ? l.slice(10) : l).split('\t').length >= 7);
  return tabbed ? netscape(clean, nowMs / 1000, expiries) : header(clean);
}

/** Where the cookie file came from: an env var (or an explicit option), or the default cookie file. */
export type CookieOrigin = 'env' | 'default';

/** A read cookie file. `stamp` identifies its content (mtime + hash), never carrying a cookie. */
export interface CookieLogin {
  jar: Map<string, string>;
  /** The `_pinterest_sess` expiry, when a Netscape file carries one. */
  expires?: Date;
  stamp: string;
}

/**
 * The default cookie file: `%APPDATA%\\botticelli\\pinterest.cookie` on Windows, else
 * `$XDG_CONFIG_HOME/botticelli/pinterest.cookie` (only an absolute XDG_CONFIG_HOME counts), else
 * `~/.config/botticelli/pinterest.cookie`.
 */
export function defaultCookieFile(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = os.homedir()): string {
  if (platform === 'win32') {
    return path.win32.join(env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), 'botticelli', 'pinterest.cookie');
  }
  const xdg = env.XDG_CONFIG_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(home, '.config');
  return path.join(base, 'botticelli', 'pinterest.cookie');
}

/**
 * Read the cookie file. Refuses (RefusedError, never with contents) a file that is missing,
 * unreadable, readable by group or others (not on Windows), over 64 KB, or without a live
 * `_pinterest_sess`. The checks run on the opened descriptor, so the file cannot change between them.
 * A missing default cookie file is no login: `undefined`, not a refusal.
 */
export async function readCookieFile(file: string, from: CookieOrigin): Promise<CookieLogin | undefined> {
  const refuse = (why: string) =>
    new RefusedError(from === 'env' ? `${ENV_VAR} points to ${file}, which ${why}` : `The Pinterest login file ${file} ${why}`);
  const handle = await open(file, 'r').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' && from === 'default') return undefined;
    throw refuse(err.code === 'ENOENT' ? 'does not exist' : `cannot be opened (${err.code ?? 'error'})`);
  });
  if (!handle) return undefined;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw refuse('is not a file');
    if (process.platform !== 'win32' && stat.mode & 0o077) {
      throw refuse(`can be read by other users. Run: chmod 600 ${file}`);
    }
    if (stat.size > MAX_BYTES) throw refuse('is larger than 64 KB');
    const buf = Buffer.alloc(Math.min(stat.size, MAX_BYTES) + 1);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    if (bytesRead > MAX_BYTES) throw refuse('is larger than 64 KB');
    const expiries = new Map<string, number>();
    const jar = parse(buf.toString('utf8', 0, bytesRead), Date.now(), expiries);
    if (!jar.has(SESSION_COOKIE)) {
      throw refuse(`has no live ${SESSION_COOKIE} cookie. Export the cookies of a logged-in pinterest.com again`);
    }
    const seconds = expiries.get(SESSION_COOKIE);
    const stamp = `${stat.mtimeMs}:${createHash('sha256').update(buf.subarray(0, bytesRead)).digest('hex')}`;
    return { jar, expires: seconds === undefined ? undefined : new Date(seconds * 1000), stamp };
  } catch (err) {
    if (err instanceof RefusedError) throw err;
    throw refuse(`cannot be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
  } finally {
    await handle.close();
  }
}

/** Read the cookie file an env var points to; a missing file is refused. */
export async function loadCookieFile(file: string): Promise<Map<string, string>> {
  // An 'env' read never returns undefined: a missing file is refused.
  return (await readCookieFile(file, 'env'))!.jar;
}

/**
 * Delete the cookie file at exactly `file`: a regular file or a symlink (the link, never its
 * target). Anything else is refused and left in place; never recursive. `false` when nothing
 * was there, including when it vanished between the check and the unlink.
 */
export async function removeCookieFile(file: string): Promise<boolean> {
  const stat = await lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  });
  if (!stat) return false;
  if (!stat.isFile() && !stat.isSymbolicLink()) throw new RefusedError(`${file} is not a file; nothing was deleted`);
  try {
    await unlink(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
  return true;
}
