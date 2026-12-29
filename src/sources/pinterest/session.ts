// The cookie jar of one Pinterest source. Pinterest hands out a csrf token and a session
// cookie on the first answer and expects both back (the token also as a header) afterwards.

export interface Session {
  /** Cookie and CSRF headers to add to the next request. Empty before the first answer. */
  headers(): Record<string, string>;
  /** A copy of the cookies it holds now. Secrets: only for another session, never for a message. */
  cookies(): Map<string, string>;
  /** Remember the cookies an answer sets. */
  absorb(res: Response): void;
  /** Forget what the answers set. A degraded session keeps serving the same short feed. A seeded session goes back to its seed. */
  reset(): void;
  /** The session was seeded with a login (a cookie file) and has not been dropped. */
  loggedIn(): boolean;
  /** Forget the login for the rest of the process: the jar is empty and stays anonymous. */
  drop(): void;
}

/** Pinterest answered as if logged out: it says so by setting `_auth=0`, on a 200 too (seen 2026-12-28). */
export const answeredLoggedOut = (res: Response): boolean => res.headers.getSetCookie().some((line) => /^\s*_auth\s*=\s*0\s*(?:;|$)/.test(line));

/** `seed` is the cookies of a logged-in browser; without it the session starts anonymous. */
export function createSession(seed?: Map<string, string>): Session {
  const jar = new Map<string, string>(seed);
  let dead = false;

  const gone = (attrs: string[]): boolean =>
    attrs.some((attr) => {
      const [k = '', v = ''] = attr.split('=').map((s) => s.trim());
      const key = k.toLowerCase();
      if (key === 'max-age') return Number(v) <= 0;
      if (key === 'expires') {
        const when = Date.parse(v);
        return !Number.isNaN(when) && when <= Date.now();
      }
      return false;
    });

  return {
    headers() {
      if (jar.size === 0) return {};
      const out: Record<string, string> = {
        Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
      };
      const csrf = jar.get('csrftoken');
      if (csrf) out['X-CSRFToken'] = csrf;
      return out;
    },

    cookies() {
      return new Map(jar);
    },

    absorb(res) {
      for (const line of res.headers.getSetCookie()) {
        const [pair = '', ...attrs] = line.split(';');
        const eq = pair.indexOf('=');
        if (eq < 1) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (!value || gone(attrs)) jar.delete(name);
        else jar.set(name, value);
      }
    },

    reset() {
      jar.clear();
      if (seed && !dead) for (const [name, value] of seed) jar.set(name, value);
    },

    loggedIn() {
      return seed !== undefined && !dead;
    },

    drop() {
      dead = true;
      jar.clear();
    },
  };
}
