// The Pinterest login window (ADR 0006). A visible Chromium opens Pinterest's own login page in a
// fresh context (botticelli's throwaway profile, never the user's Chrome profile, sandbox on); the
// user logs in there and this module waits until a probe confirms the session. The browser is a
// seam: the subset of playwright's API used here, so unit tests inject a fake and playwright-core
// loads lazily. No cookie value ever goes into a result's reason or detail.
import { type BrowserCookie, isPinterestHost } from './cookie-file.js';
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
  | { ok: false; reason: 'cancelled' | 'timeout' | 'unconfirmed' | 'no-browser'; detail?: string };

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
 * until the timeout. Never throws; the browser is closed on every path.
 */
export async function runLoginWindow(o: {
  launch: LaunchLoginBrowser;
  probe: (jar: Map<string, string>) => Promise<ProbeAnswer>;
  timeoutMs?: number;
  pollMs?: number;
  retryMs?: number;
}): Promise<LoginWindowResult> {
  const timeoutMs = o.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const pollMs = o.pollMs ?? POLL_MS;
  const retryMs = o.retryMs ?? RETRY_MS;
  const cancelled: LoginWindowResult = { ok: false, reason: 'cancelled' };
  let browser: LoginBrowser;
  try {
    browser = await o.launch();
  } catch (err) {
    return { ok: false, reason: 'no-browser', detail: firstLine(err) };
  }
  // Nothing from here is a secret yet, but the catch below reports no detail anyway: once cookies
  // exist, an error message could quote one.
  let closed = false;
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
      if (closed) return cancelled;
      // a slow or aborted load: the user may still log in on the page
    }
    /** The last value with a definite answer (logged out): never asked again. */
    let probed: string | undefined;
    /** The last value the probe could not tell about, and when it may be asked again. */
    let unsure: { session: string; retryAt: number } | undefined;
    while (Date.now() < deadline) {
      if (closed) return cancelled;
      let all: BrowserCookie[] = [];
      try {
        all = await context.cookies();
      } catch {
        if (closed) return cancelled;
      }
      const kept = all.filter((c) => isPinterestHost(bareDomain(c)));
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
        if (closed) return cancelled;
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
    if (closed) return cancelled;
    // The deadline came while the probe could not tell about the current session: that is not a
    // missed login, and saying "timed out" would send the user to log in again for nothing.
    return { ok: false, reason: unsure !== undefined ? 'unconfirmed' : 'timeout' };
  } catch {
    // newContext/newPage failed: the window went away (cancelled) or the browser broke at start.
    return closed ? cancelled : { ok: false, reason: 'no-browser', detail: 'the browser failed to open a window' };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
