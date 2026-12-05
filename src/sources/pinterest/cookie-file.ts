// The cookie file of the optional login (ADR 0004). The user makes it outside any chat; it is
// read on the first call (again after a refusal), refused unless only the owner can read it, and its contents never leave this
// module: every message below names the variable and the path, never a cookie.
import { open } from 'node:fs/promises';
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

function netscape(text: string, nowSeconds: number): Map<string, string> {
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
  const clean = text.replace(/^\uFEFF/, '');
  const tabbed = clean.split(/\r?\n/).some((l) => (l.startsWith('#HttpOnly_') ? l.slice(10) : l).split('\t').length >= 7);
  return tabbed ? netscape(clean, nowMs / 1000) : header(clean);
}

/**
 * Read the cookie file. Refuses (RefusedError, never with contents) a file that is missing,
 * unreadable, readable by group or others (not on Windows), over 64 KB, or without a live
 * `_pinterest_sess`. The checks run on the opened descriptor, so the file cannot change between them.
 */
export async function loadCookieFile(file: string): Promise<Map<string, string>> {
  const refuse = (why: string) => new RefusedError(`${ENV_VAR} points to ${file}, which ${why}`);
  const handle = await open(file, 'r').catch((err: NodeJS.ErrnoException) => {
    throw refuse(err.code === 'ENOENT' ? 'does not exist' : `cannot be opened (${err.code ?? 'error'})`);
  });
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
    const jar = parseCookies(buf.toString('utf8', 0, bytesRead));
    if (!jar.has(SESSION_COOKIE)) {
      throw refuse(`has no live ${SESSION_COOKIE} cookie. Export the cookies of a logged-in pinterest.com again`);
    }
    return jar;
  } catch (err) {
    if (err instanceof RefusedError) throw err;
    throw refuse(`cannot be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
  } finally {
    await handle.close();
  }
}
