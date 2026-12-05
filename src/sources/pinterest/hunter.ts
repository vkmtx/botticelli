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
