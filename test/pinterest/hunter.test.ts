// Hunter candidate building, offline: a request the real site sent becomes a Candidate template,
// or a refusal. Sniffed requests are third-party input that ends up persisted, so abuse comes first.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserLaunchOrder,
  cachedChromium,
  candidateFromRequest,
  candidateProblem,
  HUNT_ORIGIN,
  hunt,
  type HuntBrowser,
  type HuntResponse,
  type HuntVars,
  playwrightCacheDir,
  rankCandidates,
  templatize,
} from '../../src/sources/pinterest/hunter.js';
import type { Candidate } from '../../src/sources/pinterest/registry.js';

const SEARCH_VARS: HuntVars = { query: 'poster', query_uri: 'poster' };
const HANDLER = { 'x-pinterest-pws-handler': 'www/search/[scope].js' };

/** A resource request URL the way the site sends it. */
function requestUrl(resource: string, sourceUrl: string, options: unknown, origin = HUNT_ORIGIN): string {
  const u = new URL(`${origin}/resource/${resource}/get/`);
  u.searchParams.set('source_url', sourceUrl);
  u.searchParams.set('data', JSON.stringify({ options, context: {} }));
  u.searchParams.set('_', '1733400000000');
  return u.toString();
}

const searchOptions = { query: 'poster', scope: 'pins', rs: 'typed', bookmarks: ['abc'], request_identifier: 'r1', client_tracking_params: 'x' };
const searchUrl = (over: { origin?: string; resource?: string; sourceUrl?: string; options?: unknown } = {}) =>
  requestUrl(
    over.resource ?? 'BaseSearchResource',
    over.sourceUrl ?? '/search/pins/?q=poster&rs=typed',
    'options' in over ? over.options : searchOptions,
    over.origin,
  );

const good: Candidate = {
  resource: 'BaseSearchResource',
  handler: 'www/search/[scope].js',
  sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
  options: { query: '{query}' },
};

describe('candidateFromRequest refuses third-party input', () => {
  it.each([
    ['another host', 'https://evil.example'],
    ['plain http', 'http://www.pinterest.com'],
    ['a look-alike host', 'https://www.pinterest.com.evil.example'],
    ['a look-alike suffix', 'https://pinterest.com.evil.io'],
    ['a look-alike prefix', 'https://evilpinterest.com'],
    ['plain http on a regional host', 'http://br.pinterest.com'],
    ['a non-default port', 'https://br.pinterest.com:8443'],
    ['userinfo', 'https://user:pw@br.pinterest.com'],
  ])('refuses a request on %s', (_name, origin) => {
    const out = candidateFromRequest('search', searchUrl({ origin }), HANDLER, SEARCH_VARS);
    expect(typeof out).toBe('string');
  });

  it.each(['Evil..Resource', '../XResource'])('refuses resource %s', (resource) => {
    const url = `${HUNT_ORIGIN}/resource/${resource}/get/?source_url=%2Fsearch%2F&data=${encodeURIComponent(JSON.stringify({ options: { query: 'poster' } }))}`;
    expect(typeof candidateFromRequest('search', url, HANDLER, SEARCH_VARS)).toBe('string');
  });

  it('refuses a handler with a newline', () => {
    const out = candidateFromRequest('search', searchUrl(), { 'x-pinterest-pws-handler': 'www/x.js\nSet-Cookie: a=b' }, SEARCH_VARS);
    expect(typeof out).toBe('string');
  });

  it.each(['//evil.example/', 'https://evil.example/', '/a\\b'])('refuses source_url %s', (sourceUrl) => {
    expect(typeof candidateFromRequest('search', searchUrl({ sourceUrl }), HANDLER, SEARCH_VARS)).toBe('string');
  });

  it('refuses options that are an array', () => {
    expect(typeof candidateFromRequest('search', searchUrl({ options: ['poster'] }), HANDLER, SEARCH_VARS)).toBe('string');
  });

  it('refuses options over 16 KB', () => {
    const options = { query: 'poster', pad: 'x'.repeat(17000) };
    expect(typeof candidateFromRequest('search', searchUrl({ options }), HANDLER, SEARCH_VARS)).toBe('string');
  });

  it('refuses a search candidate with no {query}: it would answer "poster" forever', () => {
    const options = { query: 'something else', scope: 'pins' };
    const out = candidateFromRequest('search', searchUrl({ options, sourceUrl: '/search/pins/?rs=typed' }), HANDLER, SEARCH_VARS);
    expect(out).toMatch(/placeholder/);
  });

  it('refuses unparseable data and a missing handler without throwing', () => {
    const bad = `${HUNT_ORIGIN}/resource/BaseSearchResource/get/?source_url=%2Fsearch%2F&data=%7Bnot-json`;
    expect(typeof candidateFromRequest('search', bad, HANDLER, SEARCH_VARS)).toBe('string');
    expect(typeof candidateFromRequest('search', searchUrl(), {}, SEARCH_VARS)).toBe('string');
    expect(typeof candidateFromRequest('search', 'not a url', HANDLER, SEARCH_VARS)).toBe('string');
  });
});

/** The same request sent as a POST with a form body, the way a logged-in page sends it. */
function postBody(sourceUrl: string, options: unknown): string {
  return new URLSearchParams({ source_url: sourceUrl, data: JSON.stringify({ options, context: {} }) }).toString();
}
const FORM = { ...HANDLER, 'content-type': 'application/x-www-form-urlencoded' };
const BR_POST = 'https://br.pinterest.com/resource/BaseSearchResource/get/';

describe('candidateFromRequest reads a POST form body', () => {
  it('accepts a POST BaseSearchResource on a regional host, templated like the GET one', () => {
    const body = postBody('/search/pins/?q=poster&rs=typed', searchOptions);
    const out = candidateFromRequest('search', BR_POST, FORM, SEARCH_VARS, { method: 'POST', postData: body });
    expect(out).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', rs: 'typed' },
    });
  });

  it('accepts a form content type with a charset', () => {
    const body = postBody('/search/pins/?q=poster', { query: 'poster' });
    const headers = { ...HANDLER, 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' };
    expect(typeof candidateFromRequest('search', BR_POST, headers, SEARCH_VARS, { method: 'POST', postData: body })).toBe('object');
  });

  it('refuses a body over 64 KB before parsing it', () => {
    const body = postBody('/search/pins/?q=poster', { query: 'poster', pad: 'x'.repeat(70_000) });
    expect(candidateFromRequest('search', BR_POST, FORM, SEARCH_VARS, { method: 'POST', postData: body })).toMatch(/64 KB/);
  });

  it('refuses a body that is not form-encoded', () => {
    const json = JSON.stringify({ source_url: '/search/pins/?q=poster', data: { options: { query: 'poster' } } });
    const headers = { ...HANDLER, 'content-type': 'application/json' };
    expect(candidateFromRequest('search', BR_POST, headers, SEARCH_VARS, { method: 'POST', postData: json })).toMatch(/form/);
    expect(candidateFromRequest('search', BR_POST, HANDLER, SEARCH_VARS, { method: 'POST', postData: postBody('/s/', { query: 'poster' }) })).toMatch(/form/);
  });

  it('refuses a form body with no source_url, and a POST with no body', () => {
    const body = new URLSearchParams({ data: JSON.stringify({ options: { query: 'poster' } }) }).toString();
    expect(candidateFromRequest('search', BR_POST, FORM, SEARCH_VARS, { method: 'POST', postData: body })).toBe('no source_url');
    expect(typeof candidateFromRequest('search', BR_POST, FORM, SEARCH_VARS, { method: 'POST', postData: null })).toBe('string');
  });

  it('ignores the query of a POST: only the body counts', () => {
    const url = searchUrl({ origin: 'https://br.pinterest.com' });
    const body = new URLSearchParams({ data: JSON.stringify({ options: { query: 'poster' } }) }).toString();
    expect(candidateFromRequest('search', url, FORM, SEARCH_VARS, { method: 'POST', postData: body })).toBe('no source_url');
  });

  it('refuses any other method', () => {
    expect(candidateFromRequest('search', searchUrl(), FORM, SEARCH_VARS, { method: 'PUT', postData: null })).toMatch(/GET or POST/);
  });
});

describe('candidateProblem', () => {
  it('accepts a sound candidate', () => {
    expect(candidateProblem('search', good)).toBeUndefined();
  });

  it.each([
    ['resource', { ...good, resource: 'Evil..Resource' }],
    ['resource', { ...good, resource: 'Search' }],
    ['handler', { ...good, handler: 'a\nb' }],
    ['handler', { ...good, handler: '' }],
    ['handler', { ...good, handler: 'x'.repeat(201) }],
    ['sourceUrl', { ...good, sourceUrl: 'search/pins/' }],
    ['sourceUrl', { ...good, sourceUrl: '//evil.example/' }],
    ['sourceUrl', { ...good, sourceUrl: '/a\\b' }],
    ['sourceUrl', { ...good, sourceUrl: `/${'a'.repeat(2001)}{query_uri}` }],
    ['options', { ...good, options: [] as unknown as Record<string, unknown> }],
    ['options', { ...good, options: null as unknown as Record<string, unknown> }],
    ['options', { ...good, options: { query: '{query}', pad: 'x'.repeat(16400) } }],
  ])('refuses a bad %s', (_field, c) => {
    expect(candidateProblem('search', c as Candidate)).toEqual(expect.any(String));
  });

  it.each([
    ['search', { query: 'poster' }, false],
    ['search', { query: '{query}' }, true],
    ['related', { query: '{query}' }, false],
    ['related', { pin_id: '{pin}' }, true],
    ['pin', { id: '{pin}' }, true],
    ['visual_search', { id: '1' }, false],
    ['board', { board_url: '{board_path}' }, true],
    ['board', { board_id: '{board_id}' }, true],
    ['board', { id: '1' }, false],
    ['board_info', { username: '{username}' }, true],
    ['board_info', { slug: '{slug}' }, false],
  ])('%s with options %j has its identity placeholder: %s', (capability, options, ok) => {
    const c = { resource: 'XResource', handler: 'www/x.js', sourceUrl: '/x/', options };
    expect(candidateProblem(capability, c) === undefined).toBe(ok);
  });
});

describe('candidateFromRequest builds a template', () => {
  it('accepts a request on a regional Pinterest host (www redirects there when logged in), path-only', () => {
    const out = candidateFromRequest('search', searchUrl({ origin: 'https://br.pinterest.com' }), HANDLER, SEARCH_VARS);
    expect(out).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', rs: 'typed' },
    });
  });

  it('turns a recorded search request into the bundled shape, without volatile keys', () => {
    const out = candidateFromRequest('search', searchUrl(), HANDLER, SEARCH_VARS);
    expect(out).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', rs: 'typed' },
    });
  });

  it('templates a multi-word query in both URL forms', () => {
    const vars = { query: 'retro poster', query_uri: encodeURIComponent('retro poster') };
    const plus = candidateFromRequest(
      'search',
      searchUrl({ sourceUrl: '/search/pins/?q=retro+poster', options: { query: 'retro poster' } }),
      HANDLER,
      vars,
    );
    expect((plus as Candidate).sourceUrl).toBe('/search/pins/?q={query_uri}');
    const pct = candidateFromRequest(
      'search',
      searchUrl({ sourceUrl: '/search/pins/?q=retro%20poster', options: { query: 'retro poster' } }),
      HANDLER,
      vars,
    );
    expect((pct as Candidate).sourceUrl).toBe('/search/pins/?q={query_uri}');
  });

  it('templates a board request to {board_id} and {board_path}', () => {
    const vars = { username: 'awsmd_com', slug: 'app-design', board_path: '/awsmd_com/app-design/', board_id: '551409047272356745' };
    const url = requestUrl('BoardFeedResource', '/awsmd_com/app-design/', {
      board_id: '551409047272356745',
      board_url: '/awsmd_com/app-design/',
      page_size: 25,
      bookmarks: ['b'],
    });
    const out = candidateFromRequest('board', url, { 'x-pinterest-pws-handler': 'www/[username]/[slug].js' }, vars);
    expect(out).toEqual({
      resource: 'BoardFeedResource',
      handler: 'www/[username]/[slug].js',
      sourceUrl: '{board_path}',
      options: { board_id: '{board_id}', board_url: '{board_path}', page_size: 25 },
    });
  });
});

describe('templatize', () => {
  it('templates a crop and the pin, deep, and returns a copy', () => {
    const vars = { pin: '1128714725389331478', x: 0.1, y: 0.2, w: 0.5, h: 0.5 };
    const c: Candidate = {
      resource: 'VisualSearchFlashlightUnifiedResource',
      handler: 'www/pin/[id]/visual-search.js',
      sourceUrl: '/pin/1128714725389331478/visual-search/?x=0.1',
      options: { pin_id: '1128714725389331478', crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, nested: [{ id: '1128714725389331478' }] },
    };
    const before = structuredClone(c);
    const out = templatize(c, vars);
    expect(out.sourceUrl).toBe('/pin/{pin}/visual-search/?x=0.1');
    expect(out.options).toEqual({ pin_id: '{pin}', crop: { x: '{x}', y: '{y}', w: '{w}', h: '{h}' }, nested: [{ id: '{pin}' }] });
    expect(c).toEqual(before);
  });

  it('prefers {query} over {query_uri} in options; in the URL only the whole q value, even a short one', () => {
    const out = templatize(
      { resource: 'XResource', handler: 'h', sourceUrl: '/s/ab/?q=ab&u=ab', options: { q: 'ab', u: 'ab' } },
      { query: 'ab', query_uri: 'ab' },
    );
    expect(out.options).toEqual({ q: '{query}', u: 'ab' });
    expect(out.sourceUrl).toBe('/s/ab/?q={query_uri}&u=ab');
  });
});

describe('rankCandidates', () => {
  const c = (resource: string): Candidate => ({ resource, handler: 'h', sourceUrl: '/', options: {} });

  it('puts the capability hint first, keeps arrival order otherwise', () => {
    const out = rankCandidates('search', [c('UserResource'), c('BaseSearchResource'), c('ApiResource'), c('TypeaheadSearchResource')]);
    expect(out.map((x) => x.resource)).toEqual(['BaseSearchResource', 'TypeaheadSearchResource', 'UserResource', 'ApiResource']);
  });

  it('keeps at most five', () => {
    const list = ['AResource', 'BResource', 'CResource', 'DResource', 'EResource', 'FResource', 'PinResource'].map(c);
    const out = rankCandidates('pin', list);
    expect(out).toHaveLength(5);
    expect(out[0]!.resource).toBe('PinResource');
  });
});

// ---------------------------------------------------------------------------------------------
// hunt(): the browser run, with an injected fake browser (no real Chrome in unit tests).

/** A response the fake page fires; `body` is what `text()` answers. */
function response(
  url: string,
  body: string,
  headers: Record<string, string> = HANDLER,
  req: { method?: string; postData?: string | null; status?: number } = {},
): HuntResponse {
  return {
    url: () => url,
    status: () => req.status ?? 200,
    text: async () => body,
    request: () => ({ url: () => url, headers: () => headers, method: () => req.method ?? 'GET', postData: () => req.postData ?? null }),
  };
}

const PINIMG = '{"resource_response":{"data":{"results":[{"images":{"orig":{"url":"https://i.pinimg.com/x.jpg"}}}]}}}';
const PAGE = `${HUNT_ORIGIN}/search/pins/?q=poster&rs=typed`;

interface FakeOpts {
  responses?: HuntResponse[];
  /** Responses fired by the n-th scroll (index 0 = first wheel). */
  scrolls?: HuntResponse[][];
  goto?: () => Promise<unknown>;
  addCookies?: (cookies: unknown[]) => Promise<void>;
}

/** A fake browser whose `goto` fires the queued responses to every `response` listener. */
function fakeBrowser(o: FakeOpts = {}) {
  const calls = { close: 0, cookies: [] as unknown[], contexts: [] as unknown[], gotos: [] as string[], wheels: 0 };
  const browser: HuntBrowser = {
    newContext: async (opts) => {
      calls.contexts.push(opts);
      return {
        addCookies: async (cookies) => {
          calls.cookies.push(...cookies);
          await o.addCookies?.(cookies);
        },
        newPage: async () => {
          const listeners: ((r: HuntResponse) => void)[] = [];
          return {
            on: (_event, fn) => {
              listeners.push(fn);
            },
            goto: async (url) => {
              calls.gotos.push(url);
              if (o.goto) return o.goto();
              for (const r of o.responses ?? []) for (const fn of listeners) fn(r);
              return null;
            },
            waitForTimeout: async () => {},
            mouse: {
              wheel: async () => {
                for (const r of o.scrolls?.[calls.wheels] ?? []) for (const fn of listeners) fn(r);
                calls.wheels++;
              },
            },
          };
        },
      };
    },
    close: async () => {
      calls.close++;
    },
  };
  const launchBrowser = vi.fn(async () => browser);
  return { calls, launchBrowser };
}

describe('hunt on a regional host', () => {
  it('sniffs a br.pinterest.com response; the Candidate carries no host, so the replay goes to www', async () => {
    const { launchBrowser, calls } = fakeBrowser({
      responses: [
        response(searchUrl({ origin: 'https://br.pinterest.com' }), PINIMG),
        response(searchUrl({ origin: 'http://br.pinterest.com', resource: 'HttpSearchResource' }), PINIMG),
        response(searchUrl({ origin: 'https://pinterest.com.evil.io', resource: 'EvilSearchResource' }), PINIMG),
        response(searchUrl({ origin: 'https://evilpinterest.com', resource: 'EvilerSearchResource' }), PINIMG),
      ],
    });
    const seen: Candidate[] = [];
    const out = await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      launchBrowser,
      cookies: new Map([['_pinterest_sess', 'v1']]),
      replay: async (c) => {
        seen.push(c);
        return true;
      },
    });
    expect(out.ok).toBe(true);
    expect(seen.map((c) => c.resource)).toEqual(['BaseSearchResource']);
    expect(seen[0]!.sourceUrl.startsWith('/')).toBe(true);
    expect(JSON.stringify(seen[0])).not.toContain('br.pinterest.com');
    expect(calls.gotos).toEqual([PAGE]);
    expect(calls.cookies).toEqual([{ name: '_pinterest_sess', value: 'v1', domain: '.pinterest.com', path: '/', secure: true }]);
  });
});

describe('hunt on a logged-in page (POST resources)', () => {
  it('accepts a POST-sniffed br.pinterest.com BaseSearchResource; the Candidate replays as a host-less GET template', async () => {
    const body = postBody('/search/pins/?q=poster&rs=typed', searchOptions);
    const { launchBrowser } = fakeBrowser({ responses: [response(BR_POST, PINIMG, FORM, { method: 'POST', postData: body })] });
    const seen: Candidate[] = [];
    const out = await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      launchBrowser,
      replay: async (c) => {
        seen.push(c);
        return true;
      },
    });
    expect(out.ok).toBe(true);
    expect(seen).toEqual([{ ...good, options: { query: '{query}', scope: 'pins', rs: 'typed' } }]);
    // No method, host or body survives: pinterest.ts replays it as GET on HUNT_ORIGIN.
    expect(Object.keys(seen[0]!).sort()).toEqual(['handler', 'options', 'resource', 'sourceUrl']);
    expect(JSON.stringify(seen[0])).not.toContain('br.pinterest.com');
  });

  it('ignores an oversized POST body', async () => {
    const body = postBody('/search/pins/?q=poster', { query: 'poster', pad: 'x'.repeat(70_000) });
    const { launchBrowser } = fakeBrowser({ responses: [response(BR_POST, PINIMG, FORM, { method: 'POST', postData: body })] });
    const replay = vi.fn(async () => true);
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay, launchBrowser });
    expect(out).toMatchObject({ ok: false, reason: 'the site used no resource that answers search: none seen' });
    expect(replay).not.toHaveBeenCalled();
  });
});

describe('hunt only sniffs successful answers', () => {
  it('ignores a 429 that still carries pinimg', async () => {
    const { launchBrowser } = fakeBrowser({ responses: [response(searchUrl(), PINIMG, HANDLER, { status: 429 })] });
    const replay = vi.fn(async () => true);
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay, launchBrowser });
    expect(out).toMatchObject({ ok: false, reason: 'the site used no resource that answers search: none seen' });
    expect(replay).not.toHaveBeenCalled();
  });

  it.each([199, 300, 304, 500])('ignores status %i', async (status) => {
    const { launchBrowser } = fakeBrowser({ responses: [response(searchUrl(), PINIMG, HANDLER, { status })] });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(false);
  });

  it('takes a 204-299 range answer like a 200', async () => {
    const { launchBrowser } = fakeBrowser({ responses: [response(searchUrl(), PINIMG, HANDLER, { status: 299 })] });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(true);
  });
});

describe('hunt scroll stop', () => {
  it('keeps scrolling past an accepted SearchTabResource until BaseSearchResource shows up on scroll 2', async () => {
    const tab = response(searchUrl({ resource: 'SearchTabResource' }), PINIMG);
    const base = response(searchUrl(), PINIMG);
    const { launchBrowser, calls } = fakeBrowser({ responses: [tab], scrolls: [[], [base], []] });
    const seen: string[] = [];
    const out = await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      launchBrowser,
      replay: async (c) => {
        seen.push(c.resource);
        return c.resource === 'BaseSearchResource';
      },
    });
    expect(calls.wheels).toBe(2);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.candidate.resource).toBe('BaseSearchResource');
    expect(seen).toContain('BaseSearchResource');
  });

  it('a refused hinted resource does not stop the scroll', async () => {
    // BaseSearchResource without the caller's query: refused by candidateProblem, so it cannot stop scrolling.
    const fixed = response(searchUrl({ options: { query: 'other' }, sourceUrl: '/search/pins/?rs=typed' }), PINIMG);
    const { launchBrowser, calls } = fakeBrowser({ responses: [fixed] });
    await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(calls.wheels).toBe(3);
  });
});

describe('hunt through a proxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('strips proxy user:pass from a failure message', async () => {
    vi.stubEnv('BOTTICELLI_PROXY', 'http://alice:s3cr3t-pw@proxy.example:8080');
    const launchBrowser = vi.fn(async (): Promise<HuntBrowser> => {
      throw new Error('proxy http://alice:s3cr3t-pw@proxy.example:8080 refused; auth s3cr3t-pw failed');
    });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).not.toContain('s3cr3t-pw');
    expect(out.reason).not.toContain('alice');
    expect(out.reason).toContain('proxy.example:8080');
  });

  it('strips any userinfo from a URL in a failure message', async () => {
    const { launchBrowser } = fakeBrowser({
      goto: async () => {
        throw new Error('net::ERR_PROXY_CONNECTION_FAILED at https://bob:hunter2@proxy.other:3128/');
      },
    });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).not.toContain('hunter2');
    expect(out.reason).toContain('ERR_PROXY_CONNECTION_FAILED');
  });
});

describe('hunt refuses third-party input', () => {
  it('ignores a response off the Pinterest origin and one without pinimg', async () => {
    const { launchBrowser, calls } = fakeBrowser({
      responses: [
        response(searchUrl({ origin: 'https://evil.example' }), PINIMG),
        response(searchUrl(), '{"resource_response":{"data":[]}}'),
      ],
    });
    const replay = vi.fn(async () => true);
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay, launchBrowser });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe('the site used no resource that answers search: none seen');
    expect(replay).not.toHaveBeenCalled();
    expect(calls.close).toBe(1);
  });

  it('refuses a pageUrl off the origin before launching', async () => {
    const { launchBrowser } = fakeBrowser();
    const out = await hunt({ capability: 'search', pageUrl: 'https://evil.example/', vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(false);
    expect(launchBrowser).not.toHaveBeenCalled();
  });

  it('redacts a cookie value from an error message', async () => {
    const secret = 'sekret-cookie-value-123';
    const { launchBrowser, calls } = fakeBrowser({
      addCookies: async () => {
        throw new Error(`bad cookie _pinterest_sess=${secret}`);
      },
    });
    const out = await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      replay: async () => true,
      launchBrowser,
      cookies: new Map([['_pinterest_sess', secret]]),
    });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason.includes(secret)).toBe(false);
    expect(out.reason).toContain('[redacted]');
    expect(calls.close).toBe(1);
  });
});

describe('hunt check-to-use and cleanup', () => {
  it('returns the very object replay accepted', async () => {
    const { launchBrowser } = fakeBrowser({
      responses: [
        response(searchUrl({ resource: 'TypeaheadSearchResource' }), PINIMG),
        response(searchUrl(), PINIMG),
      ],
    });
    const seen: Candidate[] = [];
    const out = await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      launchBrowser,
      replay: async (c) => {
        seen.push(c);
        return c.resource === 'BaseSearchResource';
      },
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(seen.map((c) => c.resource)).toEqual(['TypeaheadSearchResource', 'BaseSearchResource']);
    expect(out.candidate).toBe(seen[1]);
  });

  it('names the resources tried when no replay answers', async () => {
    const { launchBrowser } = fakeBrowser({ responses: [response(searchUrl(), PINIMG), response(searchUrl(), PINIMG)] });
    const replay = vi.fn(async () => false);
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay, launchBrowser });
    expect(out).toMatchObject({ ok: false, reason: 'the site used no resource that answers search: BaseSearchResource' });
    expect(replay).toHaveBeenCalledTimes(1); // deduped
  });

  it('a throwing replay counts as a refusal, not a crash', async () => {
    const { launchBrowser } = fakeBrowser({ responses: [response(searchUrl(), PINIMG)] });
    const out = await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      launchBrowser,
      replay: async () => {
        throw new Error('boom');
      },
    });
    expect(out.ok).toBe(false);
  });

  it('closes the browser on success', async () => {
    const { launchBrowser, calls } = fakeBrowser({ responses: [response(searchUrl(), PINIMG)] });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(true);
    expect(calls.close).toBe(1);
  });

  it('closes the browser when goto throws', async () => {
    const { launchBrowser, calls } = fakeBrowser({
      goto: async () => {
        throw new Error('net::ERR_NAME_NOT_RESOLVED');
      },
    });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toContain('ERR_NAME_NOT_RESOLVED');
    expect(calls.close).toBe(1);
  });

  it('times out and closes the browser when goto never resolves', async () => {
    const { launchBrowser, calls } = fakeBrowser({ goto: () => new Promise(() => {}) });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser, timeoutMs: 50 });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/^the Hunter timed out after /);
    expect(calls.close).toBe(1);
  });

  it('a close error is swallowed', async () => {
    const { launchBrowser } = fakeBrowser({ responses: [response(searchUrl(), PINIMG)] });
    const wrapped = vi.fn(async () => {
      const b = await launchBrowser();
      return { ...b, close: async () => Promise.reject(new Error('already closed')) };
    });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser: wrapped });
    expect(out.ok).toBe(true);
  });
});

describe('hunt happy path', () => {
  it('sniffs a BaseSearchResource response into the templated candidate', async () => {
    const { launchBrowser, calls } = fakeBrowser({ responses: [response(searchUrl(), PINIMG)] });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser, userAgent: 'UA/1' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.candidate).toEqual({ ...good, options: { query: '{query}', scope: 'pins', rs: 'typed' } });
    expect(typeof out.ms).toBe('number');
    expect(calls.gotos).toEqual([PAGE]);
    expect(calls.contexts).toEqual([{ userAgent: 'UA/1', locale: 'en-US' }]);
    expect(calls.wheels).toBe(0); // the hint was already seen: no scrolling
  });

  it('scrolls up to three rounds when no hinted resource shows up', async () => {
    const { launchBrowser, calls } = fakeBrowser({ responses: [] });
    await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(calls.wheels).toBe(3);
  });

  it('a missing browser says how to install one', async () => {
    const launchBrowser = vi.fn(async (): Promise<HuntBrowser> => {
      throw new Error("Chromium distribution 'chrome' is not found");
    });
    const out = await hunt({ capability: 'search', pageUrl: PAGE, vars: SEARCH_VARS, replay: async () => true, launchBrowser });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toMatch(/^no browser for the Hunter \(/);
    expect(out.reason).toContain('install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME');
  });

  it('hands the login cookies to the browser for .pinterest.com only', async () => {
    const { launchBrowser, calls } = fakeBrowser({ responses: [response(searchUrl(), PINIMG)] });
    await hunt({
      capability: 'search',
      pageUrl: PAGE,
      vars: SEARCH_VARS,
      replay: async () => true,
      launchBrowser,
      cookies: new Map([
        ['_pinterest_sess', 'v1'],
        ['csrftoken', 'v2'],
      ]),
    });
    expect(calls.cookies).toEqual([
      { name: '_pinterest_sess', value: 'v1', domain: '.pinterest.com', path: '/', secure: true },
      { name: 'csrftoken', value: 'v2', domain: '.pinterest.com', path: '/', secure: true },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Finding a browser: BOTTICELLI_CHROME, installed Chrome, playwright's default, then the newest
// Chromium already in the Playwright cache (a different build than playwright-core pins).

/** An in-memory file tree: every listed path exists, and its parents list their children. */
function fakeFs(files: string[], sep = '/') {
  const exists = new Set<string>();
  const children = new Map<string, Set<string>>();
  for (const f of files) {
    const parts = f.split(sep);
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join(sep);
      exists.add(p);
      if (i < parts.length) {
        const parent = p;
        if (!children.has(parent)) children.set(parent, new Set());
        children.get(parent)!.add(parts[i]!);
      }
    }
  }
  return {
    existsSync: (p: string) => exists.has(p),
    readdirSync: (p: string): string[] => {
      const c = children.get(p);
      if (!c) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      return [...c];
    },
  };
}

describe('playwrightCacheDir', () => {
  it.each([
    ['darwin', {}, '/Users/u/Library/Caches/ms-playwright'],
    ['linux', {}, '/home/u/.cache/ms-playwright'],
    ['linux', { XDG_CACHE_HOME: '/xdg' }, '/xdg/ms-playwright'],
    ['win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Users\\u\\AppData\\Local\\ms-playwright'],
    ['darwin', { PLAYWRIGHT_BROWSERS_PATH: '/custom' }, '/custom'],
  ] as const)('%s %j → %s', (platform, env, want) => {
    const home = platform === 'darwin' ? '/Users/u' : platform === 'linux' ? '/home/u' : 'C:\\Users\\u';
    expect(playwrightCacheDir({ env, platform, home })).toBe(want);
  });

  it('has no cache dir for PLAYWRIGHT_BROWSERS_PATH=0 or a Windows without LOCALAPPDATA', () => {
    expect(playwrightCacheDir({ env: { PLAYWRIGHT_BROWSERS_PATH: '0' }, platform: 'darwin', home: '/Users/u' })).toBeUndefined();
    expect(playwrightCacheDir({ env: {}, platform: 'win32', home: 'C:\\Users\\u' })).toBeUndefined();
  });
});

describe('cachedChromium', () => {
  const MAC = '/Users/u/Library/Caches/ms-playwright';
  const macChrome = (n: number) => `${MAC}/chromium-${n}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
  const macShell = (n: number) => `${MAC}/chromium_headless_shell-${n}/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
  const deps = (files: string[], platform: NodeJS.Platform = 'darwin', env: Record<string, string> = {}, home = '/Users/u') => ({
    fs: fakeFs(files, platform === 'win32' ? '\\' : '/'),
    env,
    platform,
    home,
  });

  it('picks the newest build whose executable exists (this machine: 1234 and 1248)', () => {
    const files = [macChrome(1234), macChrome(1248), macShell(1234), macShell(1248), `${MAC}/ffmpeg-1013/ffmpeg-mac`];
    expect(cachedChromium(deps(files))).toBe(macChrome(1248));
  });

  it('skips a newer build dir with no executable in it', () => {
    const files = [macChrome(1234), `${MAC}/chromium-1300/INSTALLATION_COMPLETE`];
    expect(cachedChromium(deps(files))).toBe(macChrome(1234));
  });

  it('takes a headless shell when it is the newest', () => {
    expect(cachedChromium(deps([macChrome(1234), macShell(1248)]))).toBe(macShell(1248));
  });

  it('knows the older macOS Chromium.app layout', () => {
    const p = `${MAC}/chromium-1100/chrome-mac/Chromium.app/Contents/MacOS/Chromium`;
    expect(cachedChromium(deps([p]))).toBe(p);
  });

  it('knows the Linux layouts', () => {
    const L = '/home/u/.cache/ms-playwright';
    expect(cachedChromium(deps([`${L}/chromium-1200/chrome-linux/chrome`], 'linux', {}, '/home/u'))).toBe(`${L}/chromium-1200/chrome-linux/chrome`);
    const shell = `${L}/chromium_headless_shell-1201/chrome-headless-shell-linux64/chrome-headless-shell`;
    expect(cachedChromium(deps([`${L}/chromium-1200/chrome-linux/chrome`, shell], 'linux', {}, '/home/u'))).toBe(shell);
  });

  it('knows the Windows layout', () => {
    const W = 'C:\\Users\\u\\AppData\\Local\\ms-playwright';
    const p = `${W}\\chromium-1200\\chrome-win\\chrome.exe`;
    expect(cachedChromium(deps([p], 'win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Users\\u'))).toBe(p);
  });

  it('honours PLAYWRIGHT_BROWSERS_PATH', () => {
    const p = '/custom/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
    expect(cachedChromium(deps([p, macChrome(1300)], 'darwin', { PLAYWRIGHT_BROWSERS_PATH: '/custom' }))).toBe(p);
  });

  it('is undefined with no cache dir, an empty cache, or a readdir that throws', () => {
    expect(cachedChromium(deps([]))).toBeUndefined();
    expect(cachedChromium(deps([`${MAC}/ffmpeg-1013/ffmpeg-mac`]))).toBeUndefined();
    expect(cachedChromium(deps([macChrome(1248)], 'win32', {}, 'C:\\Users\\u'))).toBeUndefined();
  });

  it('ignores dir names that only look like builds', () => {
    expect(cachedChromium(deps([`${MAC}/chromium-latest/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`]))).toBeUndefined();
  });
});

describe('browserLaunchOrder', () => {
  it('BOTTICELLI_CHROME first, then installed Chrome, playwright default, then the cached build', () => {
    expect(browserLaunchOrder({ BOTTICELLI_CHROME: '/opt/chrome' }, '/cache/chrome')).toEqual([
      { executablePath: '/opt/chrome', headless: true, chromiumSandbox: true },
      { channel: 'chrome', headless: true, chromiumSandbox: true },
      { headless: true, chromiumSandbox: true },
      { executablePath: '/cache/chrome', headless: true, chromiumSandbox: true },
    ]);
  });

  it('never launches without the Chromium sandbox (playwright would add --no-sandbox)', () => {
    const all = browserLaunchOrder({ BOTTICELLI_CHROME: '/opt/chrome', BOTTICELLI_PROXY: 'http://proxy.example:1' }, '/cache/chrome');
    expect(all).toHaveLength(4);
    for (const o of all) expect(o.chromiumSandbox).toBe(true);
  });

  it('skips what is not there', () => {
    expect(browserLaunchOrder({ BOTTICELLI_CHROME: '' }, undefined)).toEqual([
      { channel: 'chrome', headless: true, chromiumSandbox: true },
      { headless: true, chromiumSandbox: true },
    ]);
  });

  it('every launch goes through the proxy when one is set, credentials apart from the server', () => {
    const proxy = { server: 'http://proxy.example:8080', username: 'alice', password: 'p@ss word' };
    expect(browserLaunchOrder({ BOTTICELLI_PROXY: 'http://alice:p%40ss%20word@proxy.example:8080' }, '/cache/chrome')).toEqual([
      { channel: 'chrome', headless: true, chromiumSandbox: true, proxy },
      { headless: true, chromiumSandbox: true, proxy },
      { executablePath: '/cache/chrome', headless: true, chromiumSandbox: true, proxy },
    ]);
  });

  it('a proxy without credentials is just a server; HTTPS_PROXY counts too', () => {
    expect(browserLaunchOrder({ HTTPS_PROXY: 'http://proxy.example:3128' }, undefined)).toEqual([
      { channel: 'chrome', headless: true, chromiumSandbox: true, proxy: { server: 'http://proxy.example:3128' } },
      { headless: true, chromiumSandbox: true, proxy: { server: 'http://proxy.example:3128' } },
    ]);
  });
});

describe('templatize replaces whole values only (no over-templating)', () => {
  const search = (query: string, sourceUrl: string, options: Record<string, unknown>) =>
    candidateFromRequest('search', requestUrl('BaseSearchResource', sourceUrl, options), HANDLER, {
      query,
      query_uri: encodeURIComponent(query),
    });

  it('"arch" does not split "/search/": only the q value becomes {query_uri}', () => {
    expect(search('arch', '/search/pins/?q=arch&rs=typed', { query: 'arch', scope: 'pins', rs: 'typed' })).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', rs: 'typed' },
    });
  });

  it('"pins" templates neither `scope` nor the /pins/ path segment', () => {
    expect(search('pins', '/search/pins/?q=pins&rs=typed', { query: 'pins', scope: 'pins', rs: 'typed' })).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', rs: 'typed' },
    });
  });

  it('"typed" templates the q value, never rs=typed', () => {
    expect(search('typed', '/search/pins/?q=typed&rs=typed', { query: 'typed', scope: 'pins', rs: 'typed' })).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', rs: 'typed' },
    });
  });

  it('templates the query inside an option that is itself a source URL', () => {
    const q = 'my private query';
    const out = search(q, `/search/pins/?q=${encodeURIComponent(q)}&rs=typed`, {
      query: q,
      scope: 'pins',
      source_url: `/search/pins/?q=${encodeURIComponent(q)}&rs=typed`,
    });
    expect(out).toEqual({
      resource: 'BaseSearchResource',
      handler: 'www/search/[scope].js',
      sourceUrl: '/search/pins/?q={query_uri}&rs=typed',
      options: { query: '{query}', scope: 'pins', source_url: '/search/pins/?q={query_uri}&rs=typed' },
    });
    expect(JSON.stringify(out)).not.toMatch(/private/);
  });
});

describe('candidateFromRequest refuses a Candidate that would persist the private value', () => {
  const q = 'my private query';
  const vars = { query: q, query_uri: encodeURIComponent(q) };
  const sniff = (sourceUrl: string, options: Record<string, unknown>) =>
    candidateFromRequest('search', requestUrl('BaseSearchResource', sourceUrl, options), HANDLER, vars);

  it.each([
    ['the query in a source_url parameter it cannot place', `/search/pins/?term=${encodeURIComponent(q)}`, { query: q }],
    ['the query in a "+" form inside a nested URL', '/search/pins/?q=x', { query: q, back: '/search/?term=my+private+query' }],
    ['the query echoed in a free-text option', '/search/pins/?q=x', { query: q, title: `Results for ${q}` }],
    ['the query in an option the identity map does not name', '/search/pins/?q=x', { query: q, prefill: q }],
    ['the encoded query in a plain option string', '/search/pins/?q=x', { query: q, blob: `a=${encodeURIComponent(q)}` }],
  ])('refuses %s', (_name, sourceUrl, options) => {
    const out = sniff(sourceUrl, options);
    expect(typeof out).toBe('string');
    expect(out as string).toMatch(/would persist/);
    expect(out as string).not.toContain('private');
  });

  it('refuses a raw pin id left outside the placeholders', () => {
    const PIN = '1128714725389331478';
    const url = requestUrl('RelatedPinFeedResource', `/pin/${PIN}/`, { pin: PIN, context_pin_ids: [PIN] });
    const out = candidateFromRequest('related', url, { 'x-pinterest-pws-handler': 'www/pin/[id].js' }, { pin: PIN });
    expect(out).toMatch(/would persist/);
  });

  it('a query that is a word Pinterest uses in its own fixed requests is not taken for a leak', () => {
    const url = requestUrl('BaseSearchResource', '/search/pins/?q=pins&rs=typed', { query: 'pins', scope: 'pins', title: 'pins' });
    const out = candidateFromRequest('search', url, HANDLER, { query: 'pins', query_uri: 'pins' });
    expect(out).toMatchObject({ sourceUrl: '/search/pins/?q={query_uri}&rs=typed', options: { query: '{query}', scope: 'pins' } });
  });
});
