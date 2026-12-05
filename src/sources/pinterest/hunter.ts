// The Hunter: when every Candidate of a capability fails, it opens the real site, sniffs which
// resource the site uses now, validates it without the browser and promotes it. This part turns one
// sniffed request into a Candidate (resource name, handler, source URL template, options template
// with `{placeholders}`), or refuses it. A sniffed request is third-party input that gets persisted
// and replayed on every later call, so anything off the Pinterest origin, oddly shaped, or without
// the placeholder that carries the caller's identity (query, pin, board) is refused.
import type { Candidate } from './registry.js';

export const HUNT_ORIGIN = 'https://www.pinterest.com';

/** The call's variables, as `fill` in pinterest.ts uses them. */
export type HuntVars = Record<string, string | number>;

const RESOURCE_PATH = /^\/resource\/([A-Za-z]+Resource)\/get\/$/;
const RESOURCE_NAME = /^[A-Za-z]+Resource$/;
const HANDLER = /^[\x20-\x7e]{1,200}$/;
const MAX_SOURCE_URL = 2000;
const MAX_OPTIONS = 16384;

/** Option keys that hold per-request state (paging, tracking), never part of a template. */
const VOLATILE = ['bookmarks', 'request_identifier', 'client_tracking_params'];

/** Source URL substrings worth templating, in order. */
const URL_VARS = ['query_uri', 'pin', 'username', 'slug'];
/** Option values worth templating, in preference order (`query_uri` never: options carry the raw query). */
const OPTION_VARS = ['query', 'board_path', 'board_id', 'pin', 'username', 'slug'];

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

const MAX_RANKED = 5;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/**
 * Turn one request the site sent into a templated Candidate. A string is the refusal reason.
 * Never throws.
 */
export function candidateFromRequest(
  capability: string,
  requestUrl: string,
  headers: Record<string, string>,
  vars: HuntVars,
): Candidate | string {
  try {
    let url: URL;
    try {
      url = new URL(requestUrl);
    } catch {
      return 'not a URL';
    }
    if (url.origin !== HUNT_ORIGIN) return `off origin: ${url.origin}`;
    const resource = RESOURCE_PATH.exec(url.pathname)?.[1];
    if (!resource) return 'not a /resource/<Name>Resource/get/ request';

    const sourceUrl = url.searchParams.get('source_url');
    if (sourceUrl === null) return 'no source_url';
    const data = url.searchParams.get('data');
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
    return candidateProblem(capability, candidate) ?? candidate;
  } catch (err) {
    return `unreadable request: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Replace the call's own values with `{placeholders}`, so the Candidate serves any later call. Returns a copy. */
export function templatize(c: Candidate, vars: HuntVars): Candidate {
  let sourceUrl = c.sourceUrl;
  if (typeof vars.board_path === 'string' && sourceUrl === vars.board_path) {
    sourceUrl = '{board_path}';
  } else {
    for (const name of URL_VARS) {
      const value = vars[name];
      if (typeof value !== 'string' || value.length < 3) continue;
      const forms = name === 'query_uri' ? [value, value.replace(/%20/g, '+')] : [value];
      for (const form of forms) sourceUrl = sourceUrl.split(form).join(`{${name}}`);
    }
  }

  const exact = (s: string): string => {
    for (const name of OPTION_VARS) {
      if (Object.hasOwn(vars, name) && String(vars[name]) === s) return `{${name}}`;
    }
    return s;
  };
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') return exact(value);
    if (Array.isArray(value)) return value.map((v) => walk(v));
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

/** A response the page received (playwright `Response` subset). */
export interface HuntResponse {
  url(): string;
  text(): Promise<string>;
  request(): { url(): string; headers(): Record<string, string> };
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

interface Chromium {
  launch(options: { channel?: string; headless: boolean }): Promise<HuntBrowser>;
}

/** Headless installed Google Chrome first, then playwright's own Chromium; never downloads one. */
export const defaultLaunchBrowser: LaunchBrowser = async () => {
  const mod = (await import('playwright-core')) as unknown as { chromium?: Chromium; default?: { chromium?: Chromium } };
  const chromium = mod.chromium ?? mod.default?.chromium;
  if (!chromium) throw new Error('playwright-core has no chromium');
  let last: unknown;
  for (const options of [{ channel: 'chrome', headless: true }, { headless: true }]) {
    try {
      return await chromium.launch(options);
    } catch (err) {
      last = err;
    }
  }
  throw last;
};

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

/** Every cookie value in `text` becomes `[redacted]` (ADR 0004). Longest first, so no value leaks in part. */
function redact(text: string, cookies?: Map<string, string>): string {
  if (!cookies) return text;
  const values = [...cookies.values()].filter((v) => typeof v === 'string' && v.length > 0).sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of values) out = out.split(v).join(REDACTED);
  return out;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const firstLine = (s: string): string => s.split('\n', 1)[0]!.trim();

function isResourceResponse(url: string): boolean {
  try {
    const u = new URL(url);
    return u.origin === HUNT_ORIGIN && RESOURCE_PATH.test(u.pathname);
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
          `no browser for the Hunter (${firstLine(messageOf(err))}): install Google Chrome or run npx playwright install chromium`,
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
              const body = await response.text();
              if (!body.includes('pinimg')) return;
              const request = response.request();
              const c = candidateFromRequest(o.capability, request.url(), request.headers(), o.vars);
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
      const hint = CAPABILITY_HINT[o.capability];
      const hinted = () => !!hint && found.some((c) => c.resource.includes(hint));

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
