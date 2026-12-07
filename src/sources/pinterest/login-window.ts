// The Pinterest login window (ADR 0006). A visible Chromium opens Pinterest's own login page in a
// fresh context (botticelli's throwaway profile, never the user's Chrome profile, sandbox on); the
// user logs in there and this module waits until a probe confirms the session. The browser is a
// seam: the subset of playwright's API used here, so unit tests inject a fake and playwright-core
// loads lazily. No cookie value ever goes into a result's reason or detail.
import { type BrowserCookie, isLoginCookieHost } from './cookie-file.js';
import { launchChromium } from './hunter.js';

/** A browser tab (playwright `Page` subset). */
export interface LoginPage {
  goto(url: string, o: { waitUntil: 'domcontentloaded'; timeout: number }): Promise<unknown>;
  on(event: 'close', fn: () => void): unknown;
}

/** A browser context (playwright `BrowserContext` subset). */
export interface LoginContext {
  newPage(): Promise<LoginPage>;
  cookies(): Promise<BrowserCookie[]>;
}

/** A launched browser (playwright `Browser` subset). */
export interface LoginBrowser {
  newContext(o: { locale: string }): Promise<LoginContext>;
  on(event: 'disconnected', fn: () => void): unknown;
  close(): Promise<void>;
}

export type LaunchLoginBrowser = () => Promise<LoginBrowser>;

/** A headed Chromium, same launch order and sandbox as the Hunter's. */
export const defaultLaunchLoginBrowser: LaunchLoginBrowser = async () => (await launchChromium(false)) as LoginBrowser;

export const LOGIN_URL = 'https://www.pinterest.com/login/';
export const LOGIN_TIMEOUT_MS = 300_000;
const GOTO_TIMEOUT_MS = 30_000;
const POLL_MS = 1000;
/** A probe that could not tell asks the same session again after this long, not on every poll. */
const RETRY_MS = 3000;
const SESSION_COOKIE = '_pinterest_sess';
/** The www host receives these first; they win over regional copies of the same name in the probe jar. */
const WWW_DOMAINS = new Set(['pinterest.com', 'www.pinterest.com']);

/** What a probe can tell: logged in, logged out, or it could not tell (`'unknown'`, asked again later). */
export type ProbeAnswer = boolean | 'unknown';

export type LoginWindowResult =
  | { ok: true; cookies: BrowserCookie[] }
  | { ok: false; reason: 'cancelled' | 'aborted' | 'timeout' | 'unconfirmed' | 'no-browser'; detail?: string };

/** The timeout as the user reads it: whole minutes when it is a whole number of them, else seconds (at least 1). */
export function timeoutText(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    const m = ms / 60_000;
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  const sec = Math.max(1, Math.ceil(ms / 1000));
  return `${sec} second${sec === 1 ? '' : 's'}`;
}

const bareDomain = (c: BrowserCookie) => c.domain.replace(/^\./, '').toLowerCase();

/** name → value of the kept cookies; a www-domain entry wins over a regional one. */
function jarOf(kept: BrowserCookie[]): Map<string, string> {
  const jar = new Map<string, string>();
  for (const c of kept) if (!WWW_DOMAINS.has(bareDomain(c))) jar.set(c.name, c.value);
  for (const c of kept) if (WWW_DOMAINS.has(bareDomain(c))) jar.set(c.name, c.value);
  return jar;
}

const firstLine = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  return message.split(/\r?\n/)[0]!.trim();
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Open the login window and wait for a confirmed login. A `_pinterest_sess` alone proves nothing
 * (Pinterest sets it logged out too), so each new value is checked by `probe`: a definite answer is
 * final for that value; one that cannot tell (`'unknown'`, or a throw) asks again after `retryMs`,
 * until the timeout. Only cookies of `isLoginCookieHost` hosts are kept, probed and returned.
 *
 * `signal` is the caller's cancel (the MCP call's abort signal): already aborted, no browser is
 * launched; aborted later, the browser is closed at once and the answer is `'aborted'` without
 * waiting for a probe in flight, whose answer is then ignored. Never throws; the browser is closed on
 * every path.
 */
export async function runLoginWindow(o: {
  launch: LaunchLoginBrowser;
  probe: (jar: Map<string, string>) => Promise<ProbeAnswer>;
  timeoutMs?: number;
  pollMs?: number;
  retryMs?: number;
  signal?: AbortSignal;
}): Promise<LoginWindowResult> {
  const aborted: LoginWindowResult = { ok: false, reason: 'aborted' };
  if (o.signal?.aborted) return aborted;
  let browser: LoginBrowser;
  try {
    browser = await o.launch();
  } catch (err) {
    return o.signal?.aborted ? aborted : { ok: false, reason: 'no-browser', detail: firstLine(err) };
  }
  const state = { stopped: false };
  let onAbort = () => {};
  const abortion = new Promise<LoginWindowResult>((resolve) => {
    onAbort = () => {
      state.stopped = true;
      resolve(aborted);
      // the window goes away now, not when the current step ends
      browser.close().catch(() => undefined);
    };
  });
  if (o.signal?.aborted) onAbort();
  else o.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    // `watch` may still be inside a step when the abort wins; it checks `state.stopped` after each
    // one and ends, and what it returns then is dropped.
    return await Promise.race([watch(browser, o, state), abortion]);
  } finally {
    o.signal?.removeEventListener('abort', onAbort);
    await browser.close().catch(() => undefined);
  }
}

async function watch(
  browser: LoginBrowser,
  o: { probe: (jar: Map<string, string>) => Promise<ProbeAnswer>; timeoutMs?: number; pollMs?: number; retryMs?: number },
  state: { stopped: boolean }
): Promise<LoginWindowResult> {
  const timeoutMs = o.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const pollMs = o.pollMs ?? POLL_MS;
  const retryMs = o.retryMs ?? RETRY_MS;
  const cancelled: LoginWindowResult = { ok: false, reason: 'cancelled' };
  const aborted: LoginWindowResult = { ok: false, reason: 'aborted' };
  // Nothing from here is a secret yet, but the catch below reports no detail anyway: once cookies
  // exist, an error message could quote one.
  let closed = false;
  /** Why the wait ends early, or undefined to go on: the call's cancel wins over a closed window. */
  const ended = (): LoginWindowResult | undefined => (state.stopped ? aborted : closed ? cancelled : undefined);
  if (state.stopped) return aborted;
  try {
    const deadline = Date.now() + timeoutMs;
    browser.on('disconnected', () => {
      closed = true;
    });
    const context = await browser.newContext({ locale: 'en-US' });
    const page = await context.newPage();
    page.on('close', () => {
      closed = true;
    });
    try {
      await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT_MS });
    } catch {
      const end = ended();
      if (end) return end;
      // a slow or aborted load: the user may still log in on the page
    }
    /** The last value with a definite answer (logged out): never asked again. */
    let probed: string | undefined;
    /** The last value the probe could not tell about, and when it may be asked again. */
    let unsure: { session: string; retryAt: number } | undefined;
    while (Date.now() < deadline) {
      let end = ended();
      if (end) return end;
      let all: BrowserCookie[] = [];
      try {
        all = await context.cookies();
      } catch {
        end = ended();
        if (end) return end;
      }
      const kept = all.filter((c) => isLoginCookieHost(bareDomain(c)));
      const jar = jarOf(kept);
      const session = jar.get(SESSION_COOKIE);
      const waiting = unsure !== undefined && unsure.session === session && Date.now() < unsure.retryAt;
      if (session && session !== probed && !waiting) {
        let answer: ProbeAnswer;
        try {
          answer = await o.probe(jar);
        } catch {
          // a network error or the like: no answer about this session (the message is never reported)
          answer = 'unknown';
        }
        end = ended();
        if (end) return end;
        if (answer === true) return { ok: true, cookies: kept };
        if (answer === false) {
          probed = session;
          unsure = undefined;
        } else {
          unsure = { session, retryAt: Date.now() + retryMs };
        }
      }
      await sleep(Math.max(0, Math.min(pollMs, deadline - Date.now())));
    }
    const end = ended();
    if (end) return end;
    // The deadline came while the probe could not tell about the current session: that is not a
    // missed login, and saying "timed out" would send the user to log in again for nothing.
    return { ok: false, reason: unsure !== undefined ? 'unconfirmed' : 'timeout' };
  } catch {
    // newContext/newPage failed: the window went away (cancelled) or the browser broke at start.
    return ended() ?? { ok: false, reason: 'no-browser', detail: 'the browser failed to open a window' };
  }
}
