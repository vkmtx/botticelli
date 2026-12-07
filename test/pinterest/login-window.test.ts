// The login window, offline: a fake playwright subset scripts the cookies a real window would
// report. Cookies from other sites are third-party input and come first; the browser always closes.
import { describe, expect, it } from 'vitest';
import type { BrowserCookie } from '../../src/sources/pinterest/cookie-file.js';
import { browserLaunchOrder } from '../../src/sources/pinterest/hunter.js';
import {
  LOGIN_URL,
  type LaunchLoginBrowser,
  type LoginBrowser,
  runLoginWindow,
  timeoutText,
} from '../../src/sources/pinterest/login-window.js';

const cookie = (name: string, value: string, domain = '.pinterest.com'): BrowserCookie => ({
  name,
  value,
  domain,
  path: '/',
  expires: 2_000_000_000,
  httpOnly: true,
  secure: true,
});

const LOGGED_OUT = cookie('_pinterest_sess', 'SECRET-LOGGED-OUT');
const LOGGED_IN = cookie('_pinterest_sess', 'SECRET-LOGGED-IN');
const CSRF = cookie('csrftoken', 'SECRET-CSRF');
const GOOGLE = cookie('SID', 'SECRET-GOOGLE', 'accounts.google.com');
const EVIL = cookie('_pinterest_sess', 'SECRET-EVIL', '.evil-pinterest.com');

interface Fake {
  launch: LaunchLoginBrowser;
  closes: number;
  gotos: string[];
  locales: string[];
  closePage(): void;
}

/** Each cookies() call returns the next scripted list; the last one repeats. */
function fakeBrowser(script: BrowserCookie[][], o: { gotoThrows?: boolean } = {}): Fake {
  let pageClose: (() => void) | undefined;
  let call = 0;
  const fake: Fake = {
    closes: 0,
    gotos: [],
    locales: [],
    closePage: () => pageClose?.(),
    launch: async () => {
      const browser: LoginBrowser = {
        newContext: async ({ locale }) => {
          fake.locales.push(locale);
          return {
            newPage: async () => ({
              goto: async (url: string) => {
                fake.gotos.push(url);
                if (o.gotoThrows) throw new Error('net::ERR_ABORTED');
                return null;
              },
              on: (_event: 'close', fn: () => void) => {
                pageClose = fn;
              },
            }),
            cookies: async () => {
              const list = script[Math.min(call, script.length - 1)] ?? [];
              call += 1;
              return list;
            },
          };
        },
        on: () => undefined,
        close: async () => {
          fake.closes += 1;
        },
      };
      return browser;
    },
  };
  return fake;
}

const FAST = { timeoutMs: 200, pollMs: 5 };

describe('runLoginWindow: third-party input', () => {
  it('cookies of other sites never reach the result or the probe jar', async () => {
    const fake = fakeBrowser([[GOOGLE, EVIL, CSRF, LOGGED_IN]]);
    const jars: Map<string, string>[] = [];
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async (jar) => {
        jars.push(jar);
        return true;
      },
      ...FAST,
    });
    expect(result).toEqual({ ok: true, cookies: [CSRF, LOGGED_IN] });
    expect(jars).toHaveLength(1);
    expect([...jars[0]!.entries()]).toEqual([
      ['csrftoken', 'SECRET-CSRF'],
      ['_pinterest_sess', 'SECRET-LOGGED-IN'],
    ]);
    expect(JSON.stringify(result)).not.toContain('SECRET-GOOGLE');
    expect(JSON.stringify(result)).not.toContain('SECRET-EVIL');
  });

  it('a _pinterest_sess only on a look-alike domain is never probed', async () => {
    const fake = fakeBrowser([[EVIL]]);
    let probes = 0;
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async () => {
        probes += 1;
        return true;
      },
      ...FAST,
    });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(probes).toBe(0);
  });

  it('a _pinterest_sess set before the login (probe false) does not finish it', async () => {
    const fake = fakeBrowser([[LOGGED_OUT]]);
    const result = await runLoginWindow({ launch: fake.launch, probe: async () => false, ...FAST });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(fake.closes).toBe(1);
  });
});

describe('runLoginWindow: check-to-use', () => {
  it('probes once per distinct _pinterest_sess value, not on every poll', async () => {
    const fake = fakeBrowser([[LOGGED_OUT], [LOGGED_OUT], [LOGGED_OUT], [CSRF, LOGGED_IN]]);
    const probed: string[] = [];
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async (jar) => {
        const v = jar.get('_pinterest_sess')!;
        probed.push(v);
        return v === 'SECRET-LOGGED-IN';
      },
      ...FAST,
    });
    expect(probed).toEqual(['SECRET-LOGGED-OUT', 'SECRET-LOGGED-IN']);
    expect(result).toEqual({ ok: true, cookies: [CSRF, LOGGED_IN] });
  });

  it('a probe that throws cannot tell: the same value is probed again and a real login finishes', async () => {
    const fake = fakeBrowser([[CSRF, LOGGED_IN]]);
    let probes = 0;
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async () => {
        probes += 1;
        if (probes === 1) throw new Error('ECONNRESET SECRET-LOGGED-IN');
        return true;
      },
      ...FAST,
      retryMs: 5,
    });
    expect(result).toEqual({ ok: true, cookies: [CSRF, LOGGED_IN] });
    expect(probes).toBe(2);
  });

  it("a probe that answers 'unknown' is asked again on a later poll", async () => {
    const fake = fakeBrowser([[CSRF, LOGGED_IN]]);
    const answers: ('unknown' | boolean)[] = ['unknown', 'unknown', true];
    let probes = 0;
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async () => answers[probes++]!,
      ...FAST,
      retryMs: 5,
    });
    expect(result).toEqual({ ok: true, cookies: [CSRF, LOGGED_IN] });
    expect(probes).toBe(3);
  });

  it('a probe that never can tell backs off between tries, and the deadline ends the login as unconfirmed, not timed out', async () => {
    const fake = fakeBrowser([[LOGGED_OUT]]);
    let probes = 0;
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async () => {
        probes += 1;
        throw new Error('network down SECRET-LOGGED-OUT');
      },
      timeoutMs: 200,
      pollMs: 5,
      retryMs: 60,
    });
    expect(result).toEqual({ ok: false, reason: 'unconfirmed' });
    // every 60 ms, not every 5 ms poll: at most 0, 60, 120, 180 (+1 for timer slack)
    expect(probes).toBeGreaterThanOrEqual(2);
    expect(probes).toBeLessThanOrEqual(5);
    expect(fake.closes).toBe(1);
  });

  it('a new value during the back-off is probed at once', async () => {
    const fake = fakeBrowser([[LOGGED_OUT], [CSRF, LOGGED_IN]]);
    const probed: string[] = [];
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async (jar) => {
        const v = jar.get('_pinterest_sess')!;
        probed.push(v);
        return v === 'SECRET-LOGGED-IN' ? true : 'unknown';
      },
      ...FAST,
      retryMs: 60_000,
    });
    expect(result).toEqual({ ok: true, cookies: [CSRF, LOGGED_IN] });
    expect(probed).toEqual(['SECRET-LOGGED-OUT', 'SECRET-LOGGED-IN']);
  });

  it('the window closed during a probe → cancelled', async () => {
    const fake = fakeBrowser([[LOGGED_IN]]);
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async () => {
        fake.closePage();
        return true;
      },
      ...FAST,
    });
    expect(result).toEqual({ ok: false, reason: 'cancelled' });
    expect(fake.closes).toBe(1);
  });
});

describe('runLoginWindow: happy paths, the browser closed on every one', () => {
  it('cookies rotate to a logged-in session, probe true → ok with only pinterest cookies', async () => {
    const fake = fakeBrowser([[], [LOGGED_OUT, GOOGLE], [LOGGED_IN, CSRF, GOOGLE]]);
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async (jar) => jar.get('_pinterest_sess') === 'SECRET-LOGGED-IN',
      ...FAST,
    });
    expect(result).toEqual({ ok: true, cookies: [LOGGED_IN, CSRF] });
    expect(fake.gotos).toEqual([LOGIN_URL]);
    expect(fake.locales).toEqual(['en-US']);
    expect(fake.closes).toBe(1);
  });

  it('the page closed → cancelled', async () => {
    const fake = fakeBrowser([[]]);
    setTimeout(() => fake.closePage(), 20);
    const result = await runLoginWindow({ launch: fake.launch, probe: async () => true, ...FAST });
    expect(result).toEqual({ ok: false, reason: 'cancelled' });
    expect(fake.closes).toBe(1);
  });

  it('a goto failure while the window is open keeps waiting for the login', async () => {
    const fake = fakeBrowser([[LOGGED_IN]], { gotoThrows: true });
    const result = await runLoginWindow({ launch: fake.launch, probe: async () => true, ...FAST });
    expect(result).toEqual({ ok: true, cookies: [LOGGED_IN] });
  });

  it('no login before the deadline → timeout', async () => {
    const fake = fakeBrowser([[]]);
    const started = Date.now();
    const result = await runLoginWindow({ launch: fake.launch, probe: async () => true, ...FAST });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    expect(fake.closes).toBe(1);
  });

  it('the launch fails → no-browser with the first line of the error', async () => {
    const result = await runLoginWindow({
      launch: async () => {
        throw new Error("Executable doesn't exist\nmore");
      },
      probe: async () => true,
      ...FAST,
    });
    expect(result).toEqual({ ok: false, reason: 'no-browser', detail: "Executable doesn't exist" });
  });

  it('a browser whose close() throws still yields the result', async () => {
    const fake = fakeBrowser([[LOGGED_IN]]);
    const launch: LaunchLoginBrowser = async () => {
      const b = await fake.launch();
      return { ...b, close: async () => Promise.reject(new Error('already closed')) };
    };
    const result = await runLoginWindow({ launch, probe: async () => true, ...FAST });
    expect(result).toEqual({ ok: true, cookies: [LOGGED_IN] });
  });
});

describe('runLoginWindow: the call is cancelled (AbortSignal)', () => {
  it('a signal already aborted → aborted, and no browser is launched', async () => {
    let launched = 0;
    const fake = fakeBrowser([[LOGGED_IN]]);
    const ac = new AbortController();
    ac.abort();
    const result = await runLoginWindow({
      launch: async () => {
        launched += 1;
        return fake.launch();
      },
      probe: async () => true,
      ...FAST,
      signal: ac.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(launched).toBe(0);
  });

  it('an abort while waiting closes the window at once and ends the wait', async () => {
    const fake = fakeBrowser([[LOGGED_OUT]]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    const started = Date.now();
    const result = await runLoginWindow({ launch: fake.launch, probe: async () => false, timeoutMs: 10_000, pollMs: 5, signal: ac.signal });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(fake.closes).toBeGreaterThanOrEqual(1);
  });

  it('an abort during a slow probe answers at once, and a later "logged in" answer is not taken', async () => {
    const fake = fakeBrowser([[CSRF, LOGGED_IN]]);
    const ac = new AbortController();
    let answer: ((v: boolean) => void) | undefined;
    const pending = runLoginWindow({
      launch: fake.launch,
      probe: () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
          setTimeout(() => ac.abort(), 5);
        }),
      timeoutMs: 10_000,
      pollMs: 5,
      signal: ac.signal,
    });
    const result = await pending;
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(fake.closes).toBeGreaterThanOrEqual(1);
    answer?.(true);
  });

  it('an abort while the browser is launching closes it as soon as it is up', async () => {
    const fake = fakeBrowser([[LOGGED_IN]]);
    const ac = new AbortController();
    const result = await runLoginWindow({
      launch: async () => {
        ac.abort();
        return fake.launch();
      },
      probe: async () => true,
      ...FAST,
      signal: ac.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(fake.closes).toBeGreaterThanOrEqual(1);
  });
});

describe('runLoginWindow: what the login keeps', () => {
  it('keeps the apex, www and regional pinterest.com hosts; drops other TLDs and look-alikes', async () => {
    const WWW = cookie('a', 'www', 'www.pinterest.com');
    const BR = cookie('b', 'br', 'br.pinterest.com');
    const FR = cookie('c', 'SECRET-FR', '.pinterest.fr');
    const UK = cookie('d', 'SECRET-UK', '.pinterest.co.uk');
    const TK = cookie('e', 'SECRET-TK', 'pinterest.tk');
    const DEEP = cookie('f', 'SECRET-DEEP', 'x.y.pinterest.com');
    const fake = fakeBrowser([[FR, UK, TK, EVIL, DEEP, WWW, BR, CSRF, LOGGED_IN]]);
    const result = await runLoginWindow({ launch: fake.launch, probe: async () => true, ...FAST });
    expect(result).toEqual({ ok: true, cookies: [WWW, BR, CSRF, LOGGED_IN] });
  });

  it('a _pinterest_sess only on another Pinterest TLD is never probed', async () => {
    const fake = fakeBrowser([[cookie('_pinterest_sess', 'SECRET-FR', '.pinterest.fr')]]);
    let probes = 0;
    const result = await runLoginWindow({
      launch: fake.launch,
      probe: async () => {
        probes += 1;
        return true;
      },
      ...FAST,
    });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(probes).toBe(0);
  });
});

describe('timeoutText', () => {
  it('names the real timeout in minutes or seconds', () => {
    expect(timeoutText(300_000)).toBe('5 minutes');
    expect(timeoutText(60_000)).toBe('1 minute');
    expect(timeoutText(90_000)).toBe('90 seconds');
    expect(timeoutText(200)).toBe('1 second');
  });
});

describe('browserLaunchOrder for the visible window', () => {
  it('every entry is headed and keeps the Chromium sandbox', () => {
    const order = browserLaunchOrder({}, undefined, false);
    expect(order.length).toBeGreaterThan(0);
    for (const o of order) {
      expect(o.headless).toBe(false);
      expect(o.chromiumSandbox).toBe(true);
    }
    expect(browserLaunchOrder({ BOTTICELLI_CHROME: '/opt/chrome' }, '/cache/chrome', false)).toEqual([
      { executablePath: '/opt/chrome', headless: false, chromiumSandbox: true },
      { channel: 'chrome', headless: false, chromiumSandbox: true },
      { headless: false, chromiumSandbox: true },
      { executablePath: '/cache/chrome', headless: false, chromiumSandbox: true },
    ]);
  });
});
