// Hunter candidate building, offline: a request the real site sent becomes a Candidate template,
// or a refusal. Sniffed requests are third-party input that ends up persisted, so abuse comes first.
import { describe, expect, it } from 'vitest';
import {
  candidateFromRequest,
  candidateProblem,
  HUNT_ORIGIN,
  type HuntVars,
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

  it('prefers {query} over {query_uri} in options and leaves short values alone in the URL', () => {
    const out = templatize(
      { resource: 'XResource', handler: 'h', sourceUrl: '/s/?q=ab&u=ab', options: { q: 'ab' } },
      { query: 'ab', query_uri: 'ab' },
    );
    expect(out.options).toEqual({ q: '{query}' });
    expect(out.sourceUrl).toBe('/s/?q=ab&u=ab');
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
