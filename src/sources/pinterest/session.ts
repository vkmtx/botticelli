// Pinterest ties pagination bookmarks to the anonymous session cookie, so keep one jar for
// www.pinterest.com and send it back on every resource call, with the CSRF token it issued.

export interface Session {
  /** Store the cookies a response set. */
  remember(res: Response): void;
  /** `Cookie` and `X-CSRFToken` headers for the next call (empty before the first response). */
  headers(): Record<string, string>;
  /** Forget the session: a degraded one keeps serving the same short feed. */
  clear(): void;
}

export function createSession(): Session {
  const jar = new Map<string, string>();
  return {
    remember(res) {
      for (const c of res.headers.getSetCookie?.() ?? []) {
        const pair = c.split(';')[0] ?? '';
        const i = pair.indexOf('=');
        if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
    },
    headers() {
      if (!jar.size) return {};
      const csrf = jar.get('csrftoken');
      return {
        Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(csrf ? { 'X-CSRFToken': csrf } : {}),
      };
    },
    clear() {
      jar.clear();
    },
  };
}
