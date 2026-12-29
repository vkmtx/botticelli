// The Hunter: when every Candidate of a capability fails, it opens the real site, sniffs which
// resource the site uses now, validates it without the browser and promotes it. This part turns one
// sniffed request into a Candidate (resource name, handler, source URL template, options template
// with `{placeholders}`), or refuses it. A sniffed request is third-party input that gets persisted
// and replayed on every later call, so anything off the Pinterest origin, oddly shaped, or without
// the placeholder that carries the caller's identity (query, pin, board) is refused.
import path from 'node:path';
import { isPinterestHost } from './cookie-file.js';
import { type Candidate, DEFAULT_ENDPOINTS } from './registry.js';
import { proxyFromEnv } from '../transport.js';

/** The only page the Hunter opens, and where every replay goes (pinterest.ts builds it from its own ORIGIN). */
export const HUNT_ORIGIN = 'https://www.pinterest.com';

/**
 * A sniffed request may come from any Pinterest host: logged in, www redirects to the account's
 * regional host (br.pinterest.com…). https, default port, no userinfo, host by isPinterestHost.
 * Only the path and query of such a request are kept; the host is never persisted or replayed.
 */
function isSniffableOrigin(url: URL): boolean {
  return url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' && isPinterestHost(url.hostname);
}

/** The call's variables, as `fill` in pinterest.ts uses them. */
export type HuntVars = Record<string, string | number>;

const RESOURCE_PATH = /^\/resource\/([A-Za-z]+Resource)\/get\/$/;
const RESOURCE_NAME = /^[A-Za-z]+Resource$/;
const HANDLER = /^[\x20-\x7e]{1,200}$/;
const MAX_SOURCE_URL = 2000;
const MAX_OPTIONS = 16384;
/** A POST body is read only up to this size; a bigger one is refused unparsed. */
const MAX_BODY = 65536;
const FORM_TYPE = /^application\/x-www-form-urlencoded\s*(;|$)/i;

/** Option keys that hold per-request state (paging, tracking), never part of a template. */
const VOLATILE = ['bookmarks', 'request_identifier', 'client_tracking_params'];

/**
 * URL parameters whose whole value may be the query (it becomes `{query_uri}`). Only these: a query
 * that equals a fixed value ("typed" in rs=typed) must not template that value.
 */
const QUERY_PARAMS = ['q', 'query'];
/** Variables whose value may fill a whole path segment or URL parameter value, in order. Never the query: "pins" is also a path segment. */
const URL_VARS = ['pin', 'username', 'slug'];
/**
 * Per variable, in preference order, the option keys whose whole value may be that variable
 * (`query_uri` never: options carry the raw query). A value under any other key stays as sniffed:
 * a query "pins" must not turn `scope: "pins"` into a placeholder.
 */
const OPTION_VARS: [string, string[]][] = [
  ['query', ['query', 'q', 'search_query']],
  ['board_path', ['board_url', 'board_path']],
  ['board_id', ['board_id', 'id']],
  ['pin', ['pin', 'pin_id', 'id']],
  ['username', ['username']],
  ['slug', ['slug']],
];
/** Variables whose raw value must never be persisted outside a placeholder. */
const PRIVATE_VARS = ['query', 'pin', 'board_id', 'board_path'];
/** Shorter values are too common to tell apart from fixed text, and too short to be worth keeping private. */
const MIN_PRIVATE = 3;

/** Per capability: at least one of these placeholders, or the Candidate answers one fixed thing forever. */
const IDENTITY: Record<string, string[]> = {
  search: ['{query}', '{query_uri}'],
  related: ['{pin}'],
  pin: ['{pin}'],
  visual_search: ['{pin}'],
  board: ['{board_id}', '{board_path}'],
  board_info: ['{board_path}', '{username}'],
};

/** A substring of the resource name that marks the likely answer for a capability. */
export const CAPABILITY_HINT: Record<string, string> = {
  search: 'Search',
  related: 'Related',
  pin: 'PinResource',
  board: 'BoardFeed',
  board_info: 'BoardResource',
  visual_search: 'VisualSearch',
};

/**
 * When an accepted Candidate's resource name matches this, the Hunter stops scrolling: the page has
 * shown the capability's main feed. Stricter than CAPABILITY_HINT, which only ranks
 * (SearchTabResource holds "Search" but is the tab bar, not the results).
 */
const STOP_HINT: Record<string, RegExp> = {
  search: /^[A-Za-z]*SearchResource$/,
  related: /^Related[A-Za-z]*Resource$/,
  pin: /^PinResource$/,
  board: /^[A-Za-z]*BoardFeedResource$/,
  board_info: /^BoardResource$/,
  visual_search: /^VisualSearch[A-Za-z]*Resource$/,
};

const MAX_RANKED = 5;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** How the request was sent: a GET carries source_url and data in its query, a POST in its form body. */
export interface SniffedBody {
  method?: string;
  postData?: string | null;
}

/** The parameters a resource request carries: the query of a GET, the form body of a POST. A string refuses. */
function requestParams(url: URL, headers: Record<string, string>, body: SniffedBody | undefined): URLSearchParams | string {
  const method = (body?.method ?? 'GET').toUpperCase();
  if (method === 'GET') return url.searchParams;
  if (method !== 'POST') return `method ${method.slice(0, 20)} is not GET or POST`;
  const type = headers['content-type'];
  if (typeof type !== 'string' || !FORM_TYPE.test(type)) return 'POST body is not application/x-www-form-urlencoded';
  const data = body?.postData;
  if (typeof data !== 'string') return 'POST with no body';
  if (data.length > MAX_BODY || Buffer.byteLength(data, 'utf8') > MAX_BODY) return 'POST body over 64 KB';
  return new URLSearchParams(data);
}

/**
 * Turn one request the site sent into a templated Candidate. A string is the refusal reason.
 * `body` says how it was sent (GET when absent). Never throws.
 */
export function candidateFromRequest(
  capability: string,
  requestUrl: string,
  headers: Record<string, string>,
  vars: HuntVars,
  body?: SniffedBody,
): Candidate | string {
  try {
    let url: URL;
    try {
      url = new URL(requestUrl);
    } catch {
      return 'not a URL';
    }
    if (!isSniffableOrigin(url)) return `off origin: ${url.origin}`;
    const resource = RESOURCE_PATH.exec(url.pathname)?.[1];
    if (!resource) return 'not a /resource/<Name>Resource/get/ request';

    const params = requestParams(url, headers, body);
    if (typeof params === 'string') return params;
    const sourceUrl = params.get('source_url');
    if (sourceUrl === null) return 'no source_url';
    const data = params.get('data');
    if (data === null) return 'no data';
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return 'data is not JSON';
    }
    const options = isPlainObject(parsed) ? parsed.options : undefined;
    if (!isPlainObject(options)) return 'options is not an object';

    const handler = headers['x-pinterest-pws-handler'];
    if (typeof handler !== 'string') return 'no handler header';

    // fromEntries, not assignment: a sniffed "__proto__" key stays a plain own key.
    const kept = Object.fromEntries(Object.entries(options).filter(([k]) => !VOLATILE.includes(k)));

    const candidate = templatize({ resource, handler, sourceUrl, options: kept }, vars);
    return candidateProblem(capability, candidate) ?? leakProblem(candidate, vars) ?? candidate;
  } catch (err) {
    return `unreadable request: ${err instanceof Error ? err.message : String(err)}`;
  }
}

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** A URL parameter value as the site meant it ("+" is a space). */
const decodeParam = (s: string): string => decode(s.replace(/\+/g, ' '));

/** The caller's raw query: `query`, else `query_uri` decoded. */
function rawQuery(vars: HuntVars): string | undefined {
  if (typeof vars.query === 'string') return vars.query;
  if (typeof vars.query_uri === 'string') return decode(vars.query_uri);
  return undefined;
}

/** A string that is a same-site path or an absolute http(s) URL, so it is split into segments and parameters. */
const isUrlish = (s: string): boolean => (s.startsWith('/') && !s.startsWith('//')) || /^https?:\/\//i.test(s);

/** Split a path or URL into its path, its query string (without "?") and its fragment (with "#"). */
function splitUrl(s: string): { path: string; query: string | undefined; hash: string } {
  const h = s.indexOf('#');
  const hash = h < 0 ? '' : s.slice(h);
  const rest = h < 0 ? s : s.slice(0, h);
  const q = rest.indexOf('?');
  return { path: q < 0 ? rest : rest.slice(0, q), query: q < 0 ? undefined : rest.slice(q + 1), hash };
}

/**
 * Whole path segments and whole parameter values that equal a variable (raw, percent-encoded or
 * "+"-encoded: compared decoded) become its placeholder. Nothing is split inside a segment or value,
 * so a query "arch" leaves "/search/" alone. The query goes only into QUERY_PARAMS.
 */
function templateUrl(s: string, vars: HuntVars): string {
  const query = rawQuery(vars);
  const varFor = (token: string, decoded: string): string | undefined => {
    for (const name of URL_VARS) {
      const value = vars[name];
      if ((typeof value === 'string' || typeof value === 'number') && String(value).length >= MIN_PRIVATE && decoded === String(value)) {
        return `{${name}}`;
      }
    }
    return token.startsWith('{') && token.endsWith('}') ? token : undefined;
  };
  const { path: p, query: qs, hash } = splitUrl(s);
  const segments = p.split('/').map((seg) => (seg === '' ? seg : (varFor(seg, decode(seg)) ?? seg)));
  let out = segments.join('/');
  if (qs !== undefined) {
    const params = qs.split('&').map((pair) => {
      const eq = pair.indexOf('=');
      if (eq < 0) return pair;
      const key = pair.slice(0, eq);
      const raw = pair.slice(eq + 1);
      const value = decodeParam(raw);
      if (query !== undefined && query.length > 0 && QUERY_PARAMS.includes(decodeParam(key)) && value === query) {
        return `${key}={query_uri}`;
      }
      const name = varFor(raw, value);
      return name ? `${key}=${name}` : pair;
    });
    out += `?${params.join('&')}`;
  }
  return out + hash;
}

/** Replace the call's own values with `{placeholders}`, so the Candidate serves any later call. Returns a copy. */
export function templatize(c: Candidate, vars: HuntVars): Candidate {
  const sourceUrl =
    typeof vars.board_path === 'string' && c.sourceUrl === vars.board_path ? '{board_path}' : templateUrl(c.sourceUrl, vars);

  /** The placeholder for a whole option value under `key`, when the identity map names that key. */
  const byKey = (key: string | undefined, s: string): string | undefined => {
    if (key === undefined) return undefined;
    for (const [name, keys] of OPTION_VARS) {
      if (keys.includes(key) && Object.hasOwn(vars, name) && String(vars[name]) === s) return `{${name}}`;
    }
    return undefined;
  };
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      const whole = byKey(key, value);
      if (whole) return whole;
      // A whole board path is unambiguous, as for sourceUrl.
      if (typeof vars.board_path === 'string' && value === vars.board_path) return '{board_path}';
      return isUrlish(value) ? templateUrl(value, vars) : value;
    }
    // An array element is judged under its parent's key (pin_ids: [...]).
    if (Array.isArray(value)) return value.map((v) => walk(v, key));
    if (isPlainObject(value)) {
      if (key === 'crop' && ['x', 'y', 'w', 'h'].every((k) => typeof value[k] === 'number')) {
        return { x: '{x}', y: '{y}', w: '{w}', h: '{h}' };
      }
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    }
    return value;
  };

  return {
    resource: c.resource,
    handler: c.handler,
    sourceUrl,
    options: walk(c.options) as Record<string, unknown>,
  };
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** `needle` occurs in `hay` with no letter, digit or underscore right before or after it. */
function containsWord(hay: string, needle: string): boolean {
  if (needle.length === 0) return false;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const before = hay[i - 1];
    const after = hay[i + needle.length];
    if ((before === undefined || !WORD_CHAR.test(before)) && (after === undefined || !WORD_CHAR.test(after))) return true;
  }
  return false;
}

/**
 * Words Pinterest uses in its own fixed requests (the bundled table: "pins", "typed", "search"…).
 * A private value that is one of them cannot be told apart from that fixed text, so it is not checked.
 */
const FIXED_WORDS: Set<string> = (() => {
  const words = new Set<string>();
  const add = (s: string) => {
    for (const w of s.toLowerCase().split(/[^\p{L}\p{N}_-]+/u)) if (w) words.add(w);
    for (const w of s.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w) words.add(w);
  };
  const walk = (v: unknown): void => {
    if (typeof v === 'string') add(v.replace(/\{[a-z_]+\}/g, ' '));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) {
      add(k);
      walk(x);
    }
  };
  for (const list of Object.values(DEFAULT_ENDPOINTS)) for (const c of list) walk([c.handler, c.sourceUrl, c.options]);
  return words;
})();

/**
 * Why a templated Candidate would persist the caller's private value (the query, the pin, the
 * board), or undefined. Looks at every string outside its placeholders: a URL or path by its
 * decoded segments and parameter values, any other string as text, the value as a whole word in
 * its raw, percent-encoded or "+" form. The reason never carries the value.
 */
export function leakProblem(c: Candidate, vars: HuntVars): string | undefined {
  const secrets: { name: string; forms: string[] }[] = [];
  for (const name of PRIVATE_VARS) {
    const raw = name === 'query' ? rawQuery(vars) : vars[name] === undefined ? undefined : String(vars[name]);
    if (raw === undefined || raw.length < MIN_PRIVATE) continue;
    const lower = raw.toLowerCase();
    if (FIXED_WORDS.has(lower)) continue;
    const encoded = encodeURIComponent(raw).toLowerCase();
    secrets.push({ name, forms: [...new Set([lower, encoded, encoded.replace(/%20/g, '+')])] });
  }
  if (secrets.length === 0) return undefined;

  const texts: string[] = [];
  const unplaced = (s: string) => s.replace(/\{[a-z_]+\}/g, ' ');
  const collect = (s: string) => {
    texts.push(unplaced(s));
    if (!isUrlish(s)) return;
    const { path: p, query, hash } = splitUrl(s);
    for (const seg of p.split('/')) texts.push(unplaced(decode(seg)));
    for (const pair of (query ?? '').split('&')) {
      for (const part of pair.split('=')) texts.push(unplaced(decodeParam(part)));
    }
    if (hash) texts.push(unplaced(decodeParam(hash.slice(1))));
  };
  const walk = (v: unknown): void => {
    if (typeof v === 'string') collect(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isPlainObject(v)) for (const x of Object.values(v)) walk(x);
  };
  walk([c.handler, c.sourceUrl, c.options]);

  for (const text of texts) {
    const lower = text.toLowerCase();
    for (const { name, forms } of secrets) {
      if (forms.some((f) => containsWord(lower, f))) return `the template would persist the caller's ${name} outside a placeholder`;
    }
  }
  return undefined;
}

/** Why a Candidate must not be persisted, or undefined when it is sound. */
export function candidateProblem(capability: string, c: Candidate): string | undefined {
  if (typeof c.resource !== 'string' || !RESOURCE_NAME.test(c.resource)) return 'resource is not a <Name>Resource';
  if (typeof c.handler !== 'string' || !HANDLER.test(c.handler)) return 'handler is not 1-200 printable characters';
  const u = c.sourceUrl;
  if (typeof u !== 'string') return 'sourceUrl is not a string';
  // `{board_path}` fills with a path the source builds itself ("/user/slug/"), as in the bundled board entries.
  const relative = u.startsWith('/') || u.startsWith('{board_path}');
  if (!relative || u.startsWith('//') || u.includes('\\') || u.length > MAX_SOURCE_URL) {
    return 'sourceUrl is not a same-site path';
  }
  if (!isPlainObject(c.options)) return 'options is not an object';
  if (JSON.stringify(c.options).length > MAX_OPTIONS) return 'options over 16 KB';
  const needs = IDENTITY[capability];
  if (needs) {
    const text = JSON.stringify(c);
    if (!needs.some((p) => text.includes(p))) {
      return `no ${needs.join(' or ')} placeholder: it would answer the sniffed call forever`;
    }
  }
  return undefined;
}

/** Likely answers first (resource name holds the capability hint), arrival order otherwise; at most five. */
export function rankCandidates(capability: string, list: Candidate[]): Candidate[] {
  const hint = CAPABILITY_HINT[capability];
  const hit = hint ? list.filter((c) => c.resource.includes(hint)) : [];
  const rest = list.filter((c) => !hit.includes(c));
  return [...hit, ...rest].slice(0, MAX_RANKED);
}


// ---------------------------------------------------------------------------------------------
// The browser run. The browser is a seam: the subset of playwright's API the Hunter uses, so unit
// tests inject a fake and `playwright-core` loads lazily, only when a hunt really runs (ADR 0003).

/** A response the page received (playwright `Response` subset; playwright always has the optional methods). */
export interface HuntResponse {
  url(): string;
  status?(): number;
  text(): Promise<string>;
  request(): { url(): string; headers(): Record<string, string>; method?(): string; postData?(): string | null };
}

/** A browser tab (playwright `Page` subset). */
export interface HuntPage {
  on(event: 'response', fn: (response: HuntResponse) => void): unknown;
  goto(url: string, options: { waitUntil: 'domcontentloaded'; timeout: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  mouse: { wheel(dx: number, dy: number): Promise<void> };
}

/** A cookie the Hunter hands to the browser: always scoped to `.pinterest.com`, secure. */
export interface HuntCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
}

/** A browser context (playwright `BrowserContext` subset). */
export interface HuntContext {
  addCookies(cookies: HuntCookie[]): Promise<void>;
  newPage(): Promise<HuntPage>;
}

/** A launched browser (playwright `Browser` subset). */
export interface HuntBrowser {
  newContext(options: { userAgent?: string; locale: string }): Promise<HuntContext>;
  close(): Promise<void>;
}

export type LaunchBrowser = () => Promise<HuntBrowser>;

/** playwright's launch `proxy`: Chromium takes no userinfo in the server URL, so credentials ride apart. */
export interface HuntProxy {
  server: string;
  username?: string;
  password?: string;
}

export interface LaunchOptions {
  channel?: string;
  /** Always true: without it playwright adds --no-sandbox, and the Hunter loads live third-party pages with the login. */
  chromiumSandbox: true;
  executablePath?: string;
  headless: boolean;
  proxy?: HuntProxy;
}

/** The proxy URL as playwright wants it; a value that is not a URL goes as the server unchanged. */
export function huntProxy(proxy: string): HuntProxy {
  let u: URL;
  try {
    u = new URL(proxy);
  } catch {
    return { server: proxy };
  }
  const out: HuntProxy = { server: `${u.protocol}//${u.host}` };
  if (u.username) out.username = decode(u.username);
  if (u.password) out.password = decode(u.password);
  return out;
}

interface Chromium {
  launch(options: LaunchOptions): Promise<HuntBrowser>;
}

/** What the cache scan reads; injected so it stays pure under test. */
export interface CacheScan {
  fs: { readdirSync(dir: string): string[]; existsSync(file: string): boolean };
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  home: string;
}

const pathFor = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix);

/** Where Playwright keeps its browsers (PLAYWRIGHT_BROWSERS_PATH wins); undefined when there is none to scan. */
export function playwrightCacheDir(d: Pick<CacheScan, 'env' | 'platform' | 'home'>): string | undefined {
  const p = pathFor(d.platform);
  const custom = d.env.PLAYWRIGHT_BROWSERS_PATH;
  if (custom === '0') return undefined; // browsers live inside playwright-core: its default launch covers them
  if (custom) return custom;
  if (d.platform === 'darwin') return p.join(d.home, 'Library', 'Caches', 'ms-playwright');
  if (d.platform === 'win32') return d.env.LOCALAPPDATA ? p.join(d.env.LOCALAPPDATA, 'ms-playwright') : undefined;
  return p.join(d.env.XDG_CACHE_HOME || p.join(d.home, '.cache'), 'ms-playwright');
}

const CACHE_BUILD = /^(chromium|chromium_headless_shell)-(\d+)$/;

/** Executable paths inside one build dir, per platform and kind, newest layouts first. */
function buildExecutables(kind: string, platform: NodeJS.Platform): string[][] {
  const shell = kind === 'chromium_headless_shell';
  if (platform === 'darwin') {
    if (shell) {
      return [
        ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
        ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
        ['chrome-mac', 'headless_shell'],
        ['chrome-mac-arm64', 'headless_shell'],
      ];
    }
    const out: string[][] = [];
    for (const dir of ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac']) {
      out.push([dir, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing']);
      out.push([dir, 'Chromium.app', 'Contents', 'MacOS', 'Chromium']);
    }
    return out;
  }
  if (platform === 'win32') {
    return shell
      ? [
          ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
          ['chrome-win', 'headless_shell.exe'],
        ]
      : [
          ['chrome-win64', 'chrome.exe'],
          ['chrome-win', 'chrome.exe'],
        ];
  }
  return shell
    ? [
        ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
        ['chrome-headless-shell-linux-arm64', 'chrome-headless-shell'],
        ['chrome-linux', 'headless_shell'],
      ]
    : [
        ['chrome-linux64', 'chrome'],
        ['chrome-linux', 'chrome'],
      ];
}

/**
 * The newest Chromium (or headless shell) already in the Playwright cache whose executable exists,
 * whatever build playwright-core pins. Full Chromium wins a tie. Never throws.
 */
export function cachedChromium(d: CacheScan): string | undefined {
  try {
    const root = playwrightCacheDir(d);
    if (!root) return undefined;
    const p = pathFor(d.platform);
    let names: string[];
    try {
      names = d.fs.readdirSync(root);
    } catch {
      return undefined;
    }
    const builds = names
      .map((name) => ({ name, m: CACHE_BUILD.exec(name) }))
      .filter((b): b is { name: string; m: RegExpExecArray } => b.m !== null)
      .map((b) => ({ name: b.name, kind: b.m[1]!, n: Number(b.m[2]) }))
      .sort((a, b) => b.n - a.n || (a.kind === 'chromium' ? -1 : 1));
    for (const b of builds) {
      for (const parts of buildExecutables(b.kind, d.platform)) {
        const file = p.join(root, b.name, ...parts);
        if (d.fs.existsSync(file)) return file;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * BOTTICELLI_CHROME, installed Google Chrome, playwright's pinned Chromium, then the newest cached build.
 * Each goes through the proxy when the environment sets one (proxyFromEnv, as every other request).
 * `headless` is false only for the login window (ADR 0006); the sandbox stays on either way.
 */
export function browserLaunchOrder(env: Record<string, string | undefined>, cached: string | undefined, headless = true): LaunchOptions[] {
  const order: LaunchOptions[] = [];
  const explicit = env.BOTTICELLI_CHROME;
  if (explicit) order.push({ executablePath: explicit, headless, chromiumSandbox: true });
  order.push({ channel: 'chrome', headless, chromiumSandbox: true }, { headless, chromiumSandbox: true });
  if (cached) order.push({ executablePath: cached, headless, chromiumSandbox: true });
  const proxy = proxyFromEnv(env as NodeJS.ProcessEnv);
  return proxy ? order.map((o) => ({ ...o, proxy: huntProxy(proxy) })) : order;
}

/**
 * Tries browserLaunchOrder in turn; never downloads a browser. Throws the first failure when all
 * fail. Returns playwright's Browser untyped: each caller casts it to its own seam.
 */
export async function launchChromium(headless: boolean): Promise<unknown> {
  const mod = (await import('playwright-core')) as unknown as { chromium?: Chromium; default?: { chromium?: Chromium } };
  const chromium = mod.chromium ?? mod.default?.chromium;
  if (!chromium) throw new Error('playwright-core has no chromium');
  const [fs, os] = await Promise.all([import('node:fs'), import('node:os')]);
  const cached = cachedChromium({ fs, env: process.env, platform: process.platform, home: os.homedir() });
  let first: unknown;
  for (const options of browserLaunchOrder(process.env, cached, headless)) {
    try {
      return await chromium.launch(options);
    } catch (err) {
      first ??= err;
    }
  }
  throw first;
}

/** The Hunter's headless browser. */
export const defaultLaunchBrowser: LaunchBrowser = async () => (await launchChromium(true)) as HuntBrowser;

export type HuntResult = { ok: true; candidate: Candidate; ms: number } | { ok: false; reason: string; ms: number };

export interface HuntOptions {
  /** Registry capability (`search`, `related`, `pin`, `board`, `board_info`, `visual_search`). */
  capability: string;
  /** The page to open; must be on HUNT_ORIGIN. */
  pageUrl: string;
  /** The failing call's variables, used to templatize what the site sends. */
  vars: HuntVars;
  /** Replays a Candidate without the browser; true when it answers the call. */
  replay: (c: Candidate) => Promise<boolean>;
  /** Login cookies (name → value), handed to the browser for `.pinterest.com` only. */
  cookies?: Map<string, string>;
  userAgent?: string;
  launchBrowser?: LaunchBrowser;
  /** From launch to the end, replays included. Default 30 000 ms. */
  timeoutMs?: number;
}

const HUNT_TIMEOUT = 30_000;
const SCROLL_ROUNDS = 3;
const SCROLL_PX = 3000;
const SCROLL_WAIT = 1500;
const REDACTED = '[redacted]';

/**
 * Every cookie value and the proxy's credentials in `text` become `[redacted]` (ADR 0004), as does
 * any userinfo in a URL. Longest first, so no value leaks in part.
 */
function redact(text: string, cookies?: Map<string, string>): string {
  const secrets = cookies ? [...cookies.values()] : [];
  const proxy = proxyFromEnv();
  if (proxy) {
    try {
      const u = new URL(proxy);
      secrets.push(u.password, decode(u.password));
      // A very short user name would mangle the message; URLs with it are caught by the userinfo pass.
      if (u.username.length >= 4) secrets.push(u.username, decode(u.username));
    } catch {
      // not a URL: nothing to pick apart; the userinfo pass below still applies
    }
  }
  const values = secrets.filter((v) => typeof v === 'string' && v.length > 0).sort((a, b) => b.length - a.length);
  let out = text.replace(/(\/\/)[^\s/@]+@/g, `$1${REDACTED}@`);
  for (const v of values) out = out.split(v).join(REDACTED);
  return out;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const firstLine = (s: string): string => s.split('\n', 1)[0]!.trim();

function isResourceResponse(url: string): boolean {
  try {
    const u = new URL(url);
    return isSniffableOrigin(u) && RESOURCE_PATH.test(u.pathname);
  } catch {
    return false;
  }
}

const seconds = (ms: number): string => (ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`);

/**
 * Open the real site, sniff the resource requests whose answers carry images, turn them into
 * Candidates, and replay each (best guess first) until one answers. Never throws.
 */
export async function hunt(o: HuntOptions): Promise<HuntResult> {
  const started = Date.now();
  const fail = (reason: string): HuntResult => ({ ok: false, reason: redact(reason, o.cookies), ms: Date.now() - started });
  const timeoutMs = o.timeoutMs ?? HUNT_TIMEOUT;

  try {
    let pageOrigin: string;
    try {
      pageOrigin = new URL(o.pageUrl).origin;
    } catch {
      return fail('the Hunter page is not a URL');
    }
    if (pageOrigin !== HUNT_ORIGIN) return fail(`the Hunter only opens ${HUNT_ORIGIN}, not ${pageOrigin}`);

    let browser: HuntBrowser | undefined;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = async (): Promise<HuntResult> => {
      try {
        const launched = await (o.launchBrowser ?? defaultLaunchBrowser)();
        if (finished) {
          // Timed out while launching: nobody else will close it.
          await launched.close().catch(() => {});
          return fail('late launch');
        }
        browser = launched;
      } catch (err) {
        return fail(
          `no browser for the Hunter (${firstLine(messageOf(err))}): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable`,
        );
      }

      const context = await browser.newContext({ userAgent: o.userAgent, locale: 'en-US' });
      if (o.cookies && o.cookies.size > 0) {
        await context.addCookies(
          [...o.cookies].map(([name, value]) => ({ name, value, domain: '.pinterest.com', path: '/', secure: true })),
        );
      }
      const page = await context.newPage();

      const found: Candidate[] = [];
      const pending: Promise<void>[] = [];
      page.on('response', (response) => {
        pending.push(
          (async () => {
            try {
              if (finished || !isResourceResponse(response.url())) return;
              // Only a success counts: a 429 page can still mention pinimg.
              const status = response.status?.();
              if (status !== undefined && !(status >= 200 && status <= 299)) return;
              const body = await response.text();
              if (!body.includes('pinimg')) return;
              const request = response.request();
              const sent = { method: request.method?.() ?? 'GET', postData: request.postData?.() ?? null };
              const c = candidateFromRequest(o.capability, request.url(), request.headers(), o.vars, sent);
              if (typeof c !== 'string') found.push(c);
            } catch {
              // An unreadable response (navigated away, body gone) is just not a Candidate.
            }
          })(),
        );
      });
      const settle = async () => {
        while (pending.length > 0) await Promise.all(pending.splice(0));
      };
      // `found` holds only accepted Candidates (candidateFromRequest runs candidateProblem).
      const stop = STOP_HINT[o.capability];
      const hinted = () => !!stop && found.some((c) => stop.test(c.resource));

      await page.goto(o.pageUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await settle();
      for (let round = 0; round < SCROLL_ROUNDS && !hinted() && !finished; round++) {
        await page.mouse.wheel(0, SCROLL_PX);
        await page.waitForTimeout(SCROLL_WAIT);
        await settle();
      }

      const seen = new Set<string>();
      const unique = found.filter((c) => {
        const key = JSON.stringify(c);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const ranked = rankCandidates(o.capability, unique);
      for (const c of ranked) {
        if (finished) break;
        let ok = false;
        try {
          ok = await o.replay(c);
        } catch {
          ok = false;
        }
        if (ok) return { ok: true, candidate: c, ms: Date.now() - started };
      }
      const names = ranked.length > 0 ? [...new Set(ranked.map((c) => c.resource))].join(', ') : 'none seen';
      return fail(`the site used no resource that answers ${o.capability}: ${names}`);
    };

    const timedOut = new Promise<HuntResult>((resolve) => {
      timer = setTimeout(() => resolve(fail(`the Hunter timed out after ${seconds(timeoutMs)}`)), timeoutMs);
    });
    const running = run().catch((err: unknown) => fail(`the Hunter failed: ${firstLine(messageOf(err))}`));
    try {
      return await Promise.race([running, timedOut]);
    } finally {
      finished = true;
      clearTimeout(timer);
      if (browser) await browser.close().catch(() => {});
    }
  } catch (err) {
    return fail(`the Hunter failed: ${messageOf(err)}`);
  }
}
