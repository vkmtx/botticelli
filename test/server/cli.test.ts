import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/server/cli.js';
import { fakeSource, makeRef } from './helpers.js';

function deps(logout?: () => Promise<string>, login?: () => Promise<string>) {
  const calls = { logout: 0, login: 0 };
  const out: string[] = [];
  const err: string[] = [];
  const source = fakeSource([makeRef('a')], {
    ...(logout
      ? {
          logout: async () => {
            calls.logout++;
            return logout();
          },
        }
      : {}),
    ...(login
      ? {
          login: async () => {
            calls.login++;
            return login();
          },
        }
      : {}),
  });
  return { calls, out, err, deps: { sources: [source], out: (s: string) => out.push(s), err: (s: string) => err.push(s) } };
}

describe('runCli', () => {
  it('no subcommand → undefined, so the server starts', async () => {
    const d = deps(async () => 'bye');
    expect(await runCli([], d.deps)).toBeUndefined();
    expect(await runCli(['--stdio'], d.deps)).toBeUndefined();
    expect(d.calls.logout).toBe(0);
  });

  it('logout pinterest → 0 and the message on out', async () => {
    const d = deps(async () => 'Logged out of Pinterest: deleted /x/pinterest.cookie. The next call is anonymous.');
    expect(await runCli(['logout', 'pinterest'], d.deps)).toBe(0);
    expect(d.out).toEqual(['Logged out of Pinterest: deleted /x/pinterest.cookie. The next call is anonymous.']);
    expect(d.err).toEqual([]);
    expect(d.calls.logout).toBe(1);
  });

  it('logout without a source → 2 and the usage naming the Sources', async () => {
    const d = deps(async () => 'bye');
    expect(await runCli(['logout'], d.deps)).toBe(2);
    expect(d.err.join('\n')).toContain('Usage: botticelli logout <source>. Sources: pinterest');
    expect(d.calls.logout).toBe(0);
  });

  it('a path-like or unknown source → 2, nothing called', async () => {
    for (const bad of ['../x', '/tmp/x', 'Pinterest', 'pinterest/', ' pinterest']) {
      const d = deps(async () => 'bye');
      expect(await runCli(['logout', bad], d.deps)).toBe(2);
      expect(d.calls.logout).toBe(0);
      expect(d.out).toEqual([]);
    }
  });

  it('a Source without logout → 1, refused', async () => {
    const d = deps();
    expect(await runCli(['logout', 'pinterest'], d.deps)).toBe(1);
    expect(d.err.join('\n')).toContain('pinterest has no login to log out of');
  });

  it('a throwing logout → 1 with the message only', async () => {
    const d = deps(async () => {
      const e = new Error('/x/pinterest.cookie is not a file; nothing was deleted');
      e.stack = 'STACK-SECRET';
      throw e;
    });
    expect(await runCli(['logout', 'pinterest'], d.deps)).toBe(1);
    expect(d.err).toEqual(['/x/pinterest.cookie is not a file; nothing was deleted']);
  });

  it('login pinterest → 0, the opening line on err, the message on out', async () => {
    const d = deps(undefined, async () => 'Logged in to Pinterest. The session is saved at /x/pinterest.cookie (readable only by you) and expires on 2027-06-01.');
    expect(await runCli(['login', 'pinterest'], d.deps)).toBe(0);
    expect(d.err).toEqual(['A browser window is opening: log in to pinterest there. botticelli waits up to 5 minutes.']);
    expect(d.out).toEqual(['Logged in to Pinterest. The session is saved at /x/pinterest.cookie (readable only by you) and expires on 2027-06-01.']);
    expect(d.calls.login).toBe(1);
    expect(d.calls.logout).toBe(0);
  });

  it('login without a source → 2 and the usage naming the Sources', async () => {
    const d = deps(undefined, async () => 'hi');
    expect(await runCli(['login'], d.deps)).toBe(2);
    expect(d.err.join('\n')).toContain('Usage: botticelli login <source>. Sources: pinterest');
    expect(d.calls.login).toBe(0);
  });

  it('login with a path-like or unknown source → 2, nothing called, no window line', async () => {
    for (const bad of ['../pinterest', '/tmp/x', 'Pinterest', 'pinterest/']) {
      const d = deps(undefined, async () => 'hi');
      expect(await runCli(['login', bad], d.deps)).toBe(2);
      expect(d.calls.login).toBe(0);
      expect(d.out).toEqual([]);
      expect(d.err.join('\n')).not.toContain('browser window');
    }
  });

  it('a Source without login → 1, refused', async () => {
    const d = deps(async () => 'bye');
    expect(await runCli(['login', 'pinterest'], d.deps)).toBe(1);
    expect(d.err).toEqual(['pinterest has no interactive login']);
  });

  it('a throwing login → 1 with the message only', async () => {
    const d = deps(undefined, async () => {
      const e = new Error('The Pinterest login timed out: no login within 5 minutes. Nothing was saved.');
      e.stack = 'STACK-SECRET';
      throw e;
    });
    expect(await runCli(['login', 'pinterest'], d.deps)).toBe(1);
    expect(d.err.at(-1)).toBe('The Pinterest login timed out: no login within 5 minutes. Nothing was saved.');
    expect(d.err.join('\n')).not.toContain('SECRET');
  });

  it('a login that throws a non-Error → 1 with a generic message', async () => {
    const d = deps(undefined, async () => {
      throw 'SECRET-RAW';
    });
    expect(await runCli(['login', 'pinterest'], d.deps)).toBe(1);
    expect(d.err.at(-1)).toBe('login failed');
  });

  it('an unrelated first argument still starts the server', async () => {
    const d = deps(async () => 'bye', async () => 'hi');
    expect(await runCli(['logins', 'pinterest'], d.deps)).toBeUndefined();
    expect(d.calls.login + d.calls.logout).toBe(0);
  });
});
