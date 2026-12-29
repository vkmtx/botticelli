// The Pinterest source. It reads the JSON resources the website itself uses (ADR 0002):
// no browser, and no login unless a cookie file sits at the default path or BOTTICELLI_PINTEREST_COOKIE_FILE
// points at one (ADR 0004, 0006).
// Which resource answers a capability is data (registry.ts), the
// pins are found by shape (extract.ts), and the network rules live in transport.ts.
import { statSync } from 'node:fs';
import { CapabilityError, NetworkError, RefusedError, SourceError } from '../../core/errors.js';
import type {
  Capabilities,
  Capability,
  CapabilityHealth,
  CollectionPage,
  FetchedImage,
  FetchedVideo,
  HealthReport,
  ImageSize,
  LoginState,
  Page,
  PageOptions,
  ReadOptions,
  Ref,
  Transport,
  VisualSearchOptions,
} from '../../core/types.js';
import { cropProblem } from '../../core/types.js';
import type { LoginOptions, Source } from '../types.js';
import {
  type BrowserCookie,
  type CookieLogin,
  defaultCookieFile,
  isLoginCookieHost,
  isPinterestHost,
  netscapeOf,
  readCookieFile,
  removeCookieFile,
  writeCookieFile,
} from './cookie-file.js';
import { CAPS, clip, extractRefs } from './extract.js';
import { defaultLaunchBrowser, hunt, type HuntResult, type LaunchBrowser } from './hunter.js';
import {
  defaultLaunchLoginBrowser,
  LOGIN_TIMEOUT_MS,
  type LaunchLoginBrowser,
  type ProbeAnswer,
  runLoginWindow,
  timeoutText,
} from './login-window.js';
import { createRegistry, DEFAULT_ENDPOINTS, defaultRegistryFile, type Candidate, type EndpointTable } from './registry.js';
import { answeredLoggedOut, createSession, type Session } from './session.js';
import { abortable, createHttp, defaultTransport, sleep, waitText } from './transport.js';

export interface PinterestOptions {
  /** The network seam. Defaults to undici's fetch through the configured proxy. */
  transport?: Transport;
  /** Where learned endpoints are kept. Defaults to BOTTICELLI_ENDPOINTS_FILE or ~/.config. */
  registryFile?: string;
  /** Sent as Accept-Language. Defaults to en-US. */
  locale?: string;
  /**
   * A cookie file of a logged-in Pinterest session (Netscape cookies.txt or one Cookie header line).
   * Defaults to BOTTICELLI_PINTEREST_COOKIE_FILE; empty means the default cookie file. Read on the first call.
   */
  cookieFile?: string;
  /** Where the default cookie file lives. Defaults to `defaultCookieFile()`. */
  defaultCookieFile?: string;
  /** The bundled Candidates. Defaults to endpoints.default.json; tests point a capability at a dead resource. */
  endpoints?: EndpointTable;
  /**
   * Starts the Hunter's browser. Defaults to playwright-core's Chrome or Chromium, but only with the
   * default transport: with an injected transport and no launcher there is no Hunter, so a test never
   * opens a real browser on the live site.
   */
  launchBrowser?: LaunchBrowser;
  /**
   * Opens the visible login window of `login()` (ADR 0006). Defaults to playwright-core's headed Chrome
   * or Chromium, but only with the default transport, the same rule as `launchBrowser`.
   */
  launchLoginBrowser?: LaunchLoginBrowser;
  /** How long `login()` waits for a confirmed login. Defaults to 5 minutes. */
  loginTimeoutMs?: number;
}

export interface PinterestSource extends Source {
  /** Download a video from the Pinterest CDN (MP4 or fragmented MP4, 200 MB at most). */
  fetchVideo(url: string, opts?: ReadOptions): Promise<FetchedVideo>;
  /** Open the login window, wait for a confirmed login, and save the session to the cookie file. */
  login(opts?: LoginOptions): Promise<string>;
}

const SOURCE = 'pinterest';
const ORIGIN = 'https://www.pinterest.com';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_PAGES = 12;
/** Pages in a row with nothing new, each already re-read, before the walk takes the feed as looping. */
const MAX_STALE_PAGES = 2;
/** Waits before the 1st, 2nd and 3rd re-read of a page that came back empty-handed. */
const REREAD_WAITS = [300, 600, 900];
const MAX_SHORT_LINK_REQUESTS = 5;
/** Redirects a resource call follows, all of them on Pinterest. */
const MAX_RESOURCE_HOPS = 3;
const EARLY_END_SHARE = 0.9;
const IMAGE_LIMIT = 30 * 1024 * 1024;
const VIDEO_LIMIT = 200 * 1024 * 1024;
const RESOURCE_LIMIT = 64 * 1024 * 1024;
const DEFAULT_LIMIT = { search: 20, related: 20, board: 25, visual_search: 20 };
/** Endpoint capabilities that answer only to a logged-in session. */
const LOGIN_ONLY = new Set(['visual_search']);
/** The notice of a dropped login, naming the file to replace; never a cookie. */
const expired = (file: string) =>
  `The Pinterest session expired (Pinterest refused the login), so Pinterest calls run anonymously. To log in again run \`login pinterest\` (in a terminal: \`botticelli login pinterest\`), or replace ${file} with a fresh cookie export: it is read again on the next call.`;
const FULL_IMAGE = { x: 0, y: 0, w: 1, h: 1 };
/** What `health()` asks for: a plain search, then a known pin and a known public board. */
const HEALTH_QUERY = 'poster';
const HEALTH_PIN = '1128714725389331478';
const HEALTH_BOARD = 'awsmd_com/app-design';
const HEALTH_LIMIT = 5;
/** The login call was cancelled by its caller (an MCP client's cancel or timeout). */
const LOGIN_ABORTED = 'The Pinterest login was cancelled: the request was cancelled, so the window was closed. Nothing was saved.';
const NEEDS_LOGIN = 'needs a Pinterest login (a cookie file at the default path or BOTTICELLI_PINTEREST_COOKIE_FILE)';
/** How long the answer about a doubtful login stands before it is asked for again. */
const LOGIN_CHECK_MS = 5 * 60 * 1000;
/** `health` warns this long before the session cookie expires. */
const EXPIRY_WARNING_MS = 7 * 24 * 60 * 60 * 1000;

/** The `_pinterest_sess` expiry (seconds) the cookie file reader takes: a www-domain entry wins over a regional one. */
function sessionExpiry(cookies: BrowserCookie[]): number | undefined {
  let rank = 0;
  let ends: number | undefined;
  for (const c of cookies) {
    const domain = c.domain.replace(/^\./, '').toLowerCase();
    if (c.name !== '_pinterest_sess' || !isPinterestHost(domain)) continue;
    const score = domain === 'pinterest.com' || domain === 'www.pinterest.com' ? 2 : 1;
    if (score < rank) continue;
    rank = score;
    ends = c.expires > 0 ? Math.floor(c.expires) : undefined;
  }
  return ends;
}

/**
 * The endpoint works and says the pin or the board does not exist. A resource Pinterest no longer has also
 * answers 404, but with no resource_response, so its error never carries this message (seen 2026-12-28).
 */
const isMissingItem = (err: SourceError): boolean => err.status === 404 && /^\w+: (?:Pin|Board) not found\b/i.test(err.message);

/** The source or the network failed: what the call read before it is still good. */
const isFailedRead = (err: unknown): boolean => err instanceof SourceError || err instanceof NetworkError;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const tidy = (v: unknown): string | undefined => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() || undefined : undefined);

// ---------------------------------------------------------------------------------------
// Inputs: cursors, pin references, short links, boards
// ---------------------------------------------------------------------------------------

/**
 * `r` is the resource that issued the cursor (absent in cursors from before it was recorded); `bm` is the bookmark
 * that fetches the page (none for the first one); `skip` counts the refs of that page already handed out.
 */
interface Cursor {
  r?: string;
  bm?: string;
  skip: number;
}

const encodeCursor = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(raw: string): Cursor {
  const refuse = () => new RefusedError('Not a cursor from this source. Pass `next` back unchanged.');
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw refuse();
  }
  if (!isObj(value)) throw refuse();
  const { r, bm, skip } = value;
  if (typeof skip !== 'number' || !Number.isInteger(skip) || skip < 0) throw refuse();
  if (r !== undefined && (typeof r !== 'string' || r === '')) throw refuse();
  if (bm !== undefined && (typeof bm !== 'string' || bm === '')) throw refuse();
  return { ...(r === undefined ? {} : { r }), ...(bm === undefined ? {} : { bm }), skip };
}

/** A URL, with or without scheme; null when the text does not look like one. */
function asUrl(text: string): URL | null {
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return new URL(text);
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#]|$)/i.test(text)) return new URL(`https://${text}`);
  } catch {
    // fall through
  }
  return null;
}

type PinCapability = 'related' | 'get' | 'visualSearch';

function anonymousId(capability: PinCapability): CapabilityError {
  return new CapabilityError(
    SOURCE,
    capability,
    'this id (e1_…) comes from a logged-out search and is anonymous, so Pinterest cannot look it up again. Use a pin link or the numeric pin id'
  );
}

/** The numeric id in `/pin/<id>/` or `/pin/<slug>--<id>/`; undefined when the path is not a pin. */
function pinIdIn(url: URL, capability: PinCapability): string | undefined {
  const segment = /^\/pin\/([^/]+)/.exec(url.pathname)?.[1];
  if (!segment) return undefined;
  if (/^e1_/i.test(segment)) throw anonymousId(capability);
  return /^(?:.*--)?(\d+)$/.exec(segment)?.[1];
}

const notAPin = (what: string, final = false) =>
  new RefusedError(`${what} is not a pin. Pass a numeric pin id, a pinterest.com/pin/<id>/ link or a pin.it short link.`, { final });

interface Board {
  username: string;
  slug: string;
  /** `/<user>/<board>/`, percent-encoded. */
  path: string;
}

/** First path segments that are Pinterest's own pages, never a user. Compared in lower case. */
const NOT_A_USER = new Set([
  'pin', 'search', 'ideas', 'today', 'settings', 'explore', 'categories', 'topics', 'source', 'business', 'resource',
  'login', 'logout', 'password', 'oauth', 'notifications', 'news_hub', 'pin-builder', 'pin-creation-tool',
]);

function parseBoard(input: string): Board {
  const text = input.trim();
  const bad = () =>
    new RefusedError(`"${text}" is not a board. Pass https://www.pinterest.com/<user>/<board>/ or <user>/<board>.`);
  let parts: string[];
  const url = asUrl(text);
  if (url) {
    if (!isPinterestHost(url.hostname.toLowerCase())) throw bad();
    parts = url.pathname.split('/').filter(Boolean);
  } else {
    parts = text.split(/[/?#]/).filter(Boolean);
    if (parts.length !== 2) throw bad();
  }
  const [rawUser, rawSlug] = parts;
  if (!rawUser || !rawSlug) throw bad();
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const username = decode(rawUser);
  const slug = decode(rawSlug);
  // `_saved`, `_created`… are the tabs of a profile
  if (NOT_A_USER.has(username.toLowerCase()) || slug.startsWith('_')) throw bad();
  const path = `/${encodeURIComponent(username)}/${encodeURIComponent(slug)}/`;
  if (parts.length > 2) {
    throw new RefusedError(
      `"${text}" goes past a board. Board sections are not supported: pass the board link ${ORIGIN}${path} for the whole board.`
    );
  }
  return { username, slug, path };
}

// ---------------------------------------------------------------------------------------
// CDN downloads
// ---------------------------------------------------------------------------------------

function cdnUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RefusedError(`"${raw}" is not a URL`);
  }
  if (url.protocol !== 'https:' || !url.hostname.toLowerCase().endsWith('.pinimg.com')) {
    throw new RefusedError(`${raw} is not an https pinimg.com URL. Only the Pinterest CDN is allowed.`);
  }
  return url;
}

const RENDITION_LADDER: Record<ImageSize, string[]> = {
  thumb: ['236x', '474x', '736x', 'originals'],
  medium: ['474x', '736x', 'originals'],
  large: ['1200x', '736x', 'originals'],
  original: ['originals'],
};

/** The URLs to try for a size, in order, ending with the URL as given. */
function imageUrls(given: URL, size: ImageSize): string[] {
  const parts = /^\/(?:originals|\d+x\d*(?:_RS)?)(\/.*)$/.exec(given.pathname);
  const urls: string[] = [];
  if (parts) {
    for (const rendition of RENDITION_LADDER[size]) {
      // resized renditions are always JPEG; an original keeps its own extension
      const rest = rendition === 'originals' ? parts[1]! : parts[1]!.replace(/\.[A-Za-z0-9]+$/, '.jpg');
      urls.push(`${given.origin}/${rendition}${rest}`);
    }
  }
  urls.push(given.href);
  return [...new Set(urls)];
}

const VIDEO_WIDTHS = [720, 540, 360];

/** A `_720w.cmfv` stream also exists in smaller widths; try them when the big one is missing. */
function videoUrls(given: URL): string[] {
  const m = /_(\d+)w\.cmfv$/.exec(given.pathname);
  const from = m ? VIDEO_WIDTHS.indexOf(Number(m[1])) : -1;
  if (from < 0) return [given.href];
  return VIDEO_WIDTHS.slice(from).map((w) => {
    const u = new URL(given.href);
    u.pathname = u.pathname.replace(/_\d+w\.cmfv$/, `_${w}w.cmfv`);
    return u.href;
  });
}

const mimeOf = (res: Response) => (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();

// ---------------------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------------------

/** A number fills a placeholder that is the whole string as a number, anywhere else as text. */
type Vars = Record<string, string | number>;

/** What one resource call gave back. */
interface Reply {
  body: unknown;
  /** The bookmark for the next page; absent at the end of the feed. */
  next?: string;
}

/**
 * Fill `{name}` placeholders in every string; a name with no variable stays as written. A string that
 * is exactly one placeholder whose variable is a number becomes that number (a crop is sent as numbers).
 */
function fill<T>(value: T, vars: Vars): T {
  if (typeof value === 'string') {
    const whole = /^\{(\w+)\}$/.exec(value)?.[1];
    if (whole !== undefined && Object.hasOwn(vars, whole) && typeof vars[whole] === 'number') return vars[whole] as T;
    return value.replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : all)) as T;
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vars)) as T;
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars)])) as T;
  return value;
}

export function createPinterestSource(opts: PinterestOptions = {}): PinterestSource {
  const http = createHttp(opts.transport ?? defaultTransport());
  const registry = createRegistry({ defaults: opts.endpoints ?? DEFAULT_ENDPOINTS, file: opts.registryFile ?? defaultRegistryFile() });
  const launchBrowser = opts.launchBrowser ?? (opts.transport ? undefined : defaultLaunchBrowser);
  const launchLoginBrowser = opts.launchLoginBrowser ?? (opts.transport ? undefined : defaultLaunchLoginBrowser);
  /** A login window is open: a second `login()` is refused until it ends. */
  let loggingIn = false;
  let session = createSession();
  /** The login as read from the file: the Hunter's browser gets its cookies while the login holds. */
  let login: CookieLogin | undefined;
  const locale = opts.locale ?? 'en-US';

  // ---- the login ----

  /** False only when nothing is at `file`; any other stat failure is left to the read, which refuses it. */
  const mayExist = (file: string): boolean => {
    try {
      return statSync(file, { throwIfNoEntry: false }) !== undefined;
    } catch {
      return true;
    }
  };

  /** The file as it stands now (identity, size, times; sync, no content): a refusal of this same file after a drop is the drop's. */
  const printOf = (file: string): string | undefined => {
    try {
      const st = statSync(file, { throwIfNoEntry: false });
      return st && `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    } catch {
      return undefined;
    }
  };

  /** An explicit file (option or env var) wins over the default cookie file. */
  const explicit = opts.cookieFile || process.env.BOTTICELLI_PINTEREST_COOKIE_FILE || undefined;
  const where = explicit
    ? { file: explicit, from: 'env' as const }
    : { file: opts.defaultCookieFile ?? defaultCookieFile(), from: 'default' as const };
  const howToLogIn =
    where.from === 'default'
      ? `it needs a Pinterest login. Put a cookie file of a logged-in pinterest.com session at ${where.file}, or set BOTTICELLI_PINTEREST_COOKIE_FILE to one`
      : 'it needs a Pinterest login. Set BOTTICELLI_PINTEREST_COOKIE_FILE to a cookie file of a logged-in pinterest.com session';
  const loginNeeded = `${howToLogIn}. Or run \`login pinterest\` (in a terminal: \`botticelli login pinterest\`)`;
  /** A login is configured: an explicit file, or a default cookie file that was there at the last read. */
  let present = where.from === 'env';
  /** The site refused the login: anonymous until a changed file is read. */
  let dropped = false;
  /** The stamp of the file whose login was refused: the same file is not taken again. */
  let droppedStamp: string | undefined;
  /** `printOf` the file taken before the read that gave the login now in use, and the one recorded at the drop. */
  let loginPrint: string | undefined;
  let droppedPrint: string | undefined;
  /** A changed file that was refused while the login before it still works: its print, and what to tell the user. */
  let refusedChange: { print: string; why: string } | undefined;
  let loading: Promise<void> | undefined;
  /** Bumped by `logout()`: a read that started before it is not applied after it. */
  let generation = 0;
  /** Back to no login: a read in flight is not applied, and no notice. `logout()` and a default cookie file deleted elsewhere. */
  const forget = () => {
    generation++;
    session = createSession();
    login = undefined;
    loginPrint = undefined;
    refusedChange = undefined;
    present = false;
    dropped = false;
    droppedStamp = undefined;
    droppedPrint = undefined;
  };
  /** `print` is the file as it stood before the read. A file whose content and mtime did not change (a chmod) keeps the running session. */
  const takeLogin = (read: CookieLogin, print: string | undefined) => {
    if (read.stamp !== login?.stamp || !session.loggedIn()) session = createSession(read.jar);
    login = read;
    loginPrint = print;
    refusedChange = undefined;
    dropped = false;
    droppedStamp = undefined;
    droppedPrint = undefined;
  };
  /**
   * While logged in: a file that changed since it was read is read again, and its login replaces the
   * running one. No file (the env var's was deleted) keeps the login. A refused file keeps it too, because
   * it still works, and `notice()` and `health()` say so. The check is one sync stat per call.
   */
  const readChange = async (): Promise<void> => {
    const print = printOf(where.file);
    if (print === undefined || print === loginPrint) {
      refusedChange = undefined;
      return;
    }
    if (print === refusedChange?.print) return;
    const started = generation;
    const sent = session;
    try {
      const read = await readCookieFile(where.file, where.from);
      // a logout, a login window or a refusal by Pinterest settled the login meanwhile: the next call looks again
      if (read && started === generation && sent === session && session.loggedIn()) takeLogin(read, print);
    } catch (err) {
      if (started !== generation || sent !== session || !session.loggedIn()) return;
      const why = err instanceof Error ? err.message : String(err);
      refusedChange = { print, why: `The Pinterest cookie file changed and the new one was refused, so the login read before it stays in use. ${why}` };
    }
  };
  /**
   * Reads the cookie file before a resource call while not logged in (while logged in, see `readChange`),
   * so a new, fixed or replaced file takes effect without a restart. A refused file makes every call fail with its RefusedError: the
   * user asked for a login, and going anonymous quietly would hide the mistake. The exception is the
   * very file whose login the site dropped, unchanged since: it stays anonymous with its notice
   * (ADR 0004: the call is retried anonymously), so an expired export does not turn into failing
   * calls. A file changed since the drop and refused fails with its reason like any other. A missing default cookie
   * file is no login, also while logged in: a `botticelli logout pinterest` in another process logs
   * this one out on its next call. Concurrent calls share one read.
   */
  const ready = (): Promise<void> =>
    (loading ??= (async () => {
      if (where.from === 'default' && !mayExist(where.file)) {
        // No default cookie file: anonymous, with no async I/O on every call (it would also stall fake timers).
        if (session.loggedIn() || dropped || login) forget();
        present = false;
        return;
      }
      if (session.loggedIn()) return readChange();
      const started = generation;
      // Taken before the read: a file replaced during the read keeps the older print, so its refusal is not swallowed.
      const print = printOf(where.file);
      let read: CookieLogin | undefined;
      try {
        read = await readCookieFile(where.file, where.from);
      } catch (err) {
        if (started !== generation) return;
        present = true;
        // the dropped file, unchanged: stays anonymous, with its notice
        if (dropped && print !== undefined && print === droppedPrint) return;
        // a new file refused: calls fail with its reason, so the expiry notice ("runs anonymously") no longer holds
        dropped = false;
        droppedStamp = undefined;
        droppedPrint = undefined;
        throw err;
      }
      if (started !== generation) return;
      present = read !== undefined || where.from === 'env';
      if (!read) return;
      if (dropped && read.stamp === droppedStamp) return; // the same refused file: stay anonymous
      takeLogin(read, print);
    })().finally(() => {
      loading = undefined;
    }));

  /**
   * The login as `health` reports it: paths and dates only, never a cookie. Reads the file first, so
   * a new or fixed file shows up; a refused file is logged out, with the refusal as the warning.
   */
  async function loginState(): Promise<LoginState> {
    let refusal: string | undefined;
    try {
      await ready();
    } catch (err) {
      refusal = err instanceof Error ? err.message : String(err);
    }
    const state: LoginState = { loggedIn: session.loggedIn() };
    if (present) {
      state.from = where.from;
      state.file = where.file;
    }
    const ends = state.loggedIn ? login?.expires : undefined;
    if (ends) state.expires = ends.toISOString().slice(0, 10);
    if (refusal) state.warning = refusal;
    else if (dropped) state.warning = expired(where.file);
    else if (refusedChange) state.warning = refusedChange.why;
    else if (ends && state.expires && ends.getTime() - Date.now() < EXPIRY_WARNING_MS)
      state.warning = `The Pinterest session expires on ${state.expires}, in less than 7 days. Log in again with \`login pinterest\`, or replace ${where.file} with a fresh cookie export.`;
    return state;
  }

  // ---- one resource call ----

  /** The URL and headers of one resource call; `sendResource` adds the cookies. */
  function resourceRequest(
    candidate: Candidate,
    vars: Vars,
    bookmark: string | undefined
  ): { url: string; headers: Record<string, string> } {
    const sourceUrl = fill(candidate.sourceUrl, vars);
    const options = fill(candidate.options, vars);
    if (bookmark) options.bookmarks = [bookmark];
    const query =
      `source_url=${encodeURIComponent(sourceUrl)}` +
      `&data=${encodeURIComponent(JSON.stringify({ options, context: {} }))}` +
      `&_=${Date.now()}`;
    return {
      url: `${ORIGIN}/resource/${candidate.resource}/get/?${query}`,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Accept-Language': locale,
        'X-Requested-With': 'XMLHttpRequest',
        'X-Pinterest-AppState': 'active',
        'X-Pinterest-PWS-Handler': candidate.handler,
        'X-Pinterest-Source-Url': sourceUrl,
      },
    };
  }

  /**
   * One resource call with the cookies of `sent`. Redirects are followed here, never by the transport: 3 at
   * most, and only to a host that may hold the login (pinterest.com, www or a regional subdomain) over https.
   * So the cookies and the CSRF token stay on Pinterest, and `onAnswer` sees only Pinterest's own answers.
   */
  async function sendResource(
    candidate: Candidate,
    request: { url: string; headers: Record<string, string> },
    sent: Session,
    onAnswer?: (res: Response) => void,
    signal?: AbortSignal
  ): Promise<{ res: Response; url: string }> {
    let { url } = request;
    for (let hops = 0; ; hops++) {
      // rebuilt per hop: the answer before may have set a cookie
      const res = await http.send(url, { redirect: 'manual', headers: { ...request.headers, ...sent.headers() }, signal }, 2);
      onAnswer?.(res);
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) return { res, url };
      void res.body?.cancel().catch(() => {});
      const refuse = (why: string) => new SourceError(SOURCE, `${candidate.resource}: redirects ${why}`, res.status);
      if (hops === MAX_RESOURCE_HOPS) throw refuse(`more than ${MAX_RESOURCE_HOPS} times`);
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw refuse('to an address that cannot be read');
      }
      if (next.protocol !== 'https:' || next.port !== '' || next.username !== '' || next.password !== '' || !isLoginCookieHost(next.hostname)) {
        throw refuse(`to ${next.host}, which is not a Pinterest address over https`);
      }
      url = next.href;
    }
  }

  interface AttemptOptions extends ReadOptions {
    /**
     * A 401/403 is just this Candidate's failure, never a reason to drop the login. Hunt validation
     * replays use it: a sniffed resource may refuse the session without the login having expired.
     */
    keepLogin?: boolean;
  }

  /** Once `signal` aborts, this and everything built on it rejects with its reason: a cancel says nothing about the endpoint. */
  async function attempt(
    capability: string,
    candidate: Candidate,
    vars: Vars,
    bookmark: string | undefined,
    o: AttemptOptions = {}
  ): Promise<Reply> {
    const { keepLogin = false, signal } = o;
    signal?.throwIfAborted();
    await ready();
    const sent = session;
    const sentLoggedIn = sent.loggedIn();
    let doubtful = false;
    // Cookies go into the session that sent the request: an answer to one from before logout() never reaches the new jar.
    // An answer given as logged out brings the cookies of a new anonymous session: they never replace the login's.
    const onAnswer = (res: Response) => {
      if (sentLoggedIn && answeredLoggedOut(res)) doubtful = true;
      else sent.absorb(res);
    };
    const { res, url } = await sendResource(candidate, resourceRequest(candidate, vars, bookmark), sent, onAnswer, signal);
    const text = new TextDecoder().decode(await http.read(res, url, RESOURCE_LIMIT, signal));

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    const answer = isObj(body) && isObj(body.resource_response) ? body.resource_response : undefined;
    const error = isObj(answer?.error) ? answer.error : undefined;

    const status = res.ok ? (typeof error?.http_status === 'number' ? error.http_status : undefined) : res.status;

    if (sentLoggedIn && !keepLogin) {
      const refused = status === 401 || status === 403 || (doubtful && res.ok && (await abortable(loginRefused(sent), signal)));
      if (refused) {
        // Sent with a session that logout() or a new login has since replaced: not this login's refusal. Retry with the current one.
        if (sent !== session) return attempt(capability, candidate, vars, bookmark, o);
        // The site no longer takes the login. Forget it until a changed file is read; what needs it stops, the rest goes on anonymously.
        session.drop();
        dropped = true;
        // A concurrent call refused with the same session already dropped it: keep what that drop recorded.
        droppedStamp = login?.stamp ?? droppedStamp;
        droppedPrint = loginPrint ?? droppedPrint;
        login = undefined;
        loginPrint = undefined;
        refusedChange = undefined;
        if (LOGIN_ONLY.has(capability)) throw new CapabilityError(SOURCE, 'visualSearch', expired(where.file));
        return attempt(capability, candidate, vars, bookmark, o);
      }
    }
    if (!res.ok || error) {
      const reason = (tidy(error?.message) ?? `HTTP ${res.status}`) + waitText(res);
      throw new SourceError(SOURCE, `${candidate.resource}: ${reason}`, status);
    }
    if (body === undefined) {
      throw new SourceError(SOURCE, `${candidate.resource}: answered with a non-JSON body`, res.status);
    }
    if (!answer) {
      throw new SourceError(SOURCE, `${candidate.resource}: the answer has no resource_response`, res.status);
    }
    const bookmarkOut = answer.bookmark;
    return {
      body,
      next: typeof bookmarkOut === 'string' && bookmarkOut && bookmarkOut !== '-end-' ? bookmarkOut : undefined,
    };
  }

  /**
   * Whether the cookies of the login window are a logged-in session: visual search answers only to one
   * (ADR 0004 amendment; `_pinterest_sess` alone proves nothing). Asks the visual_search endpoints the
   * registry knows, in the order `call` uses: an answer is logged in, an auth refusal (401/403, as the
   * HTTP status or the resource_response's) is logged out, and any other failure moves on to the next
   * endpoint. None of them definite → `'unknown'`, and the login window asks again later. A throwaway
   * session: never `session`, `dropped` or the registry (no promotion, no hunt).
   */
  async function probeLogin(jar: Map<string, string>): Promise<ProbeAnswer> {
    const probe = createSession(jar);
    for (const candidate of registry.candidates('visual_search')) {
      try {
        const { res, url } = await sendResource(candidate, resourceRequest(candidate, { pin: HEALTH_PIN, ...FULL_IMAGE }, undefined), probe);
        const text = new TextDecoder().decode(await http.read(res, url, RESOURCE_LIMIT));
        if (res.status === 401 || res.status === 403) return false;
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          body = undefined;
        }
        const answer = isObj(body) && isObj(body.resource_response) ? body.resource_response : undefined;
        const error = isObj(answer?.error) ? answer.error : undefined;
        if (error?.http_status === 401 || error?.http_status === 403) return false;
        if (res.ok && answer && answer.error == null) return true;
      } catch {
        // a network error, a refused redirect or an oversized answer: this endpoint cannot tell; the message may not be reported
      }
    }
    return 'unknown';
  }

  /** The last question about a doubtful login: which session, when, and whether Pinterest refused it. */
  let loginCheck: { of: Session; at: number; refused: Promise<boolean> } | undefined;

  /**
   * An answer to `sent` came back as logged out. One such answer is not proof, so visual search, which
   * answers only to a login, is asked: only its refusal counts, never a failure to answer. Calls at the same
   * time share the question, so it takes no cancel, and its answer stands for a while: a session that works
   * is not asked about on every request. True too when `sent` is no longer the login in use.
   * It asks with the cookies `sent` holds now, which Pinterest may have renewed since the file was read.
   * When those are refused, the ones in the file are asked about: if they still work, `sent` goes back to them.
   */
  function loginRefused(sent: Session): Promise<boolean> {
    if (sent !== session || !login) return Promise.resolve(true);
    if (loginCheck?.of !== sent || Date.now() - loginCheck.at >= LOGIN_CHECK_MS) {
      const fromFile = login.jar;
      const check = async (): Promise<boolean> => {
        const held = sent.cookies();
        if ((await probeLogin(held)) !== false) return false;
        if (sent !== session) return true; // logged out meanwhile: its cookies go nowhere any more
        if (held.size === fromFile.size && [...held].every(([name, value]) => fromFile.get(name) === value)) return true;
        const answer = await probeLogin(fromFile);
        if (answer === true) sent.reset();
        return answer === false;
      };
      loginCheck = { of: sent, at: Date.now(), refused: check() };
    }
    return loginCheck.refused;
  }

  /**
   * Ask the endpoints of a capability, in order, until one answers. Failover rules:
   * only a SourceError moves on to the next endpoint (a NetworkError ends the call at once);
   * with `cursor` only the endpoint that issued it is asked (the first one when the cursor does not say); an endpoint that really
   * answers (see `accepts`) after an earlier one failed is promoted in the registry.
   */
  async function call(
    capability: string,
    vars: Vars,
    bookmark: string | undefined,
    cursor: Cursor | undefined,
    signal: AbortSignal | undefined,
    check?: (reply: Reply) => void
  ): Promise<{ candidate: Candidate; reply: Reply }> {
    const known = registry.candidates(capability);
    if (known.length === 0) throw new SourceError(SOURCE, `Pinterest ${capability}: no endpoint is registered`);
    const issuer = cursor?.r === undefined ? known[0] : known.find((c) => c.resource === cursor.r);
    if (!issuer) {
      throw new RefusedError(
        `This cursor comes from an endpoint that Pinterest ${capability} does not use now. Run the call again without the cursor.`
      );
    }
    const tried = cursor ? [issuer] : known;

    const failures: string[] = [];
    let status: number | undefined;
    /**
     * The last answer that says something about an endpoint; a 5xx here is Pinterest being down, not a moved
     * endpoint. A login refusal does not count: logged out, the login-only fallback always gives one.
     */
    let last: SourceError | undefined;
    /** A rate limit or a missing item settles it, whatever a later endpoint adds. */
    let settled = false;
    for (const candidate of tried) {
      try {
        const reply = await attempt(capability, candidate, vars, bookmark, { signal });
        check?.(reply);
        // An empty answer proves nothing: saving it could hide a first endpoint that was only busy for a moment.
        if (failures.length > 0 && accepts(capability, reply.body, vars)) registry.promote(capability, candidate);
        return { candidate, reply };
      } catch (err) {
        signal?.throwIfAborted();
        if (!(err instanceof SourceError)) throw err;
        failures.push(err.message);
        status = err.status ?? status;
        if (err.status !== 401 && err.status !== 412) last = err;
        settled ||= err.status === 429 || isMissingItem(err);
      }
    }
    const where = cursor ? 'the endpoint that issued the cursor' : 'every known endpoint';
    const msg = `Pinterest ${capability} failed on ${where}: ${failures.join('; ')}`;
    const failed = new SourceError(SOURCE, msg, status);
    if (cursor || bookmark || settled || (last?.status ?? 0) >= 500) throw failed;

    const found = huntOnce(capability, vars);
    if (!found) throw failed;
    const result = await abortable(found, signal);
    if (!result.ok) throw new SourceError(SOURCE, `${msg}; Hunter: ${result.reason}`, status);
    const candidate = result.candidate;
    try {
      const reply = await attempt(capability, candidate, vars, bookmark, { signal });
      check?.(reply);
      return { candidate, reply };
    } catch (err) {
      signal?.throwIfAborted();
      if (!(err instanceof SourceError)) throw err;
      throw new SourceError(SOURCE, `${msg}; Hunter's ${candidate.resource}: ${err.message}`, err.status ?? status);
    }
  }

  // ---- the Hunter ----

  /** Does a reply really answer this call? A Candidate is promoted only on a yes. */
  function accepts(capability: string, body: unknown, vars: Vars): boolean {
    if (capability === 'pin') return extractRefs(body, { byId: true }).refs[0]?.id === String(vars.pin);
    if (capability === 'board_info') {
      const data = isObj(body) && isObj(body.resource_response) ? body.resource_response.data : undefined;
      return isObj(data) && (typeof data.id === 'string' || typeof data.id === 'number');
    }
    return extractRefs(body).refs.length > 0;
  }

  /** One hunt per capability per process; a failed hunt is not retried. */
  const hunts = new Map<string, Promise<HuntResult>>();
  /** The hunts still running: a caller that fails meanwhile waits for the same one, then replays it with its own vars. */
  const running = new Map<string, Promise<HuntResult>>();

  /**
   * The running hunt for this capability, or a new one. Undefined when the Hunter is off, a hunt
   * for this capability already finished, there is no browser, or no bundled page to open. It takes no
   * cancel: it is the only one of the process and others may share it, so a caller that cancels just stops waiting.
   */
  function huntOnce(capability: string, vars: Vars): Promise<HuntResult> | undefined {
    if (process.env.BOTTICELLI_HUNTER === 'off' || !launchBrowser) return undefined;
    const pending = running.get(capability);
    if (pending) return pending;
    if (hunts.has(capability)) return undefined;
    // The page is always the bundled one (never a learned Candidate), so a sniffed value never picks what the browser opens.
    const bundled = DEFAULT_ENDPOINTS[capability]?.[0];
    if (!bundled) return undefined;
    const replay = async (c: Candidate): Promise<boolean> => {
      try {
        const reply = await attempt(capability, c, vars, undefined, { keepLogin: true });
        return accepts(capability, reply.body, vars);
      } catch {
        return false;
      }
    };
    const started = hunt({
      capability,
      pageUrl: ORIGIN + fill(bundled.sourceUrl, vars),
      vars,
      userAgent: USER_AGENT,
      launchBrowser,
      cookies: session.loggedIn() ? login?.jar : undefined,
      replay,
    }).then((result) => {
      if (result.ok) {
        registry.promote(capability, result.candidate);
        process.stderr.write(`[botticelli] Hunter: ${capability} now uses ${result.candidate.resource}\n`);
      } else {
        process.stderr.write(`[botticelli] Hunter: ${capability}: ${result.reason}\n`);
      }
      running.delete(capability);
      return result;
    });
    hunts.set(capability, started);
    running.set(capability, started);
    return started;
  }

  // ---- health ----

  /** The registry capabilities a health check exercises; the last one names the endpoint that answered. */
  interface Probe extends ReadOptions {
    capability: Capability;
    /** Registry capability whose endpoint is reported. */
    endpoint: string;
    /** How many refs the request gave back. */
    run: () => Promise<number>;
    /** When it answers with no refs: the registry capability to hunt, and its variables. */
    hunt?: { capability: string; vars: Vars };
  }

  const messageOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : 'Unexpected error');

  /** One check: never throws, except the reason of a cancel. A hunt that began meanwhile (here or inside `call`) is reported. */
  async function check(p: Probe): Promise<CapabilityHealth> {
    const { signal } = p;
    signal?.throwIfAborted();
    const started = Date.now();
    const before = new Set(hunts.keys());
    const out: CapabilityHealth = { capability: p.capability, ok: false, ms: 0 };
    let error: string | undefined;
    try {
      try {
        let refs = await p.run();
        if (refs === 0) {
          error = 'answered with no refs';
          const found = p.hunt ? huntOnce(p.hunt.capability, p.hunt.vars) : undefined;
          if (found && (await abortable(found, signal)).ok) {
            refs = await p.run();
            if (refs > 0) error = undefined;
          }
        }
      } catch (err) {
        signal?.throwIfAborted();
        error = messageOf(err);
      }
      for (const [key, hunted] of hunts) {
        if (before.has(key)) continue;
        out.hunted = true;
        const result = await abortable(hunted, signal);
        if (result.ok) out.recovered = { resource: result.candidate.resource };
      }
      if (error === undefined) {
        out.ok = true;
        const endpoint = registry.candidates(p.endpoint)[0]?.resource;
        if (endpoint) out.endpoint = endpoint;
      } else {
        out.error = error;
      }
    } catch (err) {
      signal?.throwIfAborted();
      out.ok = false;
      out.error = messageOf(err);
    }
    out.ms = Date.now() - started;
    return out;
  }

  // ---- paging ----

  interface Walk {
    capability: string;
    vars: Vars;
    opts: PageOptions;
    defaultLimit: number;
    /** Pins the board says it has; a feed that ends sooner is read again. */
    expected?: number;
    /** Refs without a board of their own belong to this one. */
    collection?: Ref['collection'];
  }

  async function walk(w: Walk): Promise<Page> {
    const limit = Number.isFinite(w.opts.limit) ? Math.max(1, Math.floor(w.opts.limit!)) : w.defaultLimit;
    const media = w.opts.media ?? 'any';
    const signal = w.opts.signal;
    const given = w.opts.cursor ? decodeCursor(w.opts.cursor) : undefined;
    const start: Cursor = given ?? { skip: 0 };

    const wanted = (r: Ref) => media === 'any' || (media === 'video') === Boolean(r.video);
    const out: Ref[] = [];
    /** How many of `out` count towards the limit: all of them unless the caller passed `accepts`. */
    let accepted = 0;
    const seen = new Set<string>();
    /** Keys of every distinct, non-promoted pin the walk has read, before the media filter. */
    const distinct = new Set<string>();
    let chosen: Candidate | undefined;

    /** One page of refs, read again (fresh session when it has no bookmark) if it brought nothing new or ended too early. */
    async function readPage(bm: string | undefined, skip: number) {
      let best: { refs: Ref[]; raw: number; next?: string; fresh: number } | undefined;
      /** The page holds pins, and the walk has read every one of them before (wanted by the media filter or not). */
      let stale = false;
      const known = distinct.size;
      for (let round = 0; ; round++) {
        if (round > 0) {
          await sleep(REREAD_WAITS[round - 1]!, signal);
          if (!bm) session.reset();
        }
        let reply: Reply;
        try {
          if (chosen) {
            reply = await attempt(w.capability, chosen, w.vars, bm, { signal });
          } else {
            const first = await call(w.capability, w.vars, bm, given, signal);
            chosen = first.candidate;
            reply = first.reply;
          }
        } catch (err) {
          signal?.throwIfAborted();
          // a re-read is a precaution: when it fails, a page that brought pins stands. One that brought none
          // is a page still to be read: its `-end-` is not the end of the feed.
          if (best && distinct.size > known && isFailedRead(err)) return { ...best, stale };
          throw err;
        }
        const { refs: all, raw } = extractRefs(reply.body);
        // `all` is before the media filter and already has no ads, typed objects or repeats within the page
        for (const r of all) distinct.add(r.key);
        const refs = all.filter(wanted).map((r) => (r.collection || !w.collection ? r : { ...r, collection: w.collection }));
        const fresh = refs.slice(skip).filter((r) => !seen.has(r.key)).length;
        const page = { refs, raw, next: reply.next, fresh };
        if (!best || fresh >= best.fresh) best = page;
        stale = all.length > 0 && distinct.size === known;

        // a page that only repeats what the call already holds (a cursor past the page's end is not a repeat, and
        // neither are new pins that the media filter drops)
        const replay = skip < refs.length && fresh === 0 && stale;
        // the feed ended before the board's pin_count while the call still holds fewer refs than it asked for
        // (the feed's size is the distinct, non-promoted pins read so far: not raw items, which count ads and
        // replayed pages, and not the refs left by a media filter)
        const early =
          !w.opts.cursor &&
          !reply.next &&
          w.expected !== undefined &&
          distinct.size < EARLY_END_SHARE * w.expected &&
          accepted + fresh < limit;
        if (!(replay || early) || round >= REREAD_WAITS.length) return { ...best, stale };
      }
    }

    let bm = start.bm;
    let skip = start.skip;
    let next: Cursor | undefined;
    let stalePages = 0;
    let partial = false;
    for (let n = 0; n < MAX_PAGES; n++) {
      let page: Awaited<ReturnType<typeof readPage>>;
      try {
        page = await readPage(bm, skip);
      } catch (err) {
        signal?.throwIfAborted(); // a cancelled call gives no partial page
        if (out.length === 0 || !isFailedRead(err)) throw err;
        next = { bm, skip }; // what was read is good, and the caller can go on from the page that failed
        partial = true;
        break;
      }

      let i = Math.min(skip, page.refs.length); // a page shorter than the cursor expects counts as read
      for (; i < page.refs.length && accepted < limit; i++) {
        const ref = page.refs[i]!;
        if (!seen.has(ref.key)) {
          seen.add(ref.key);
          out.push(ref);
          if (!w.opts.accepts || w.opts.accepts(ref)) accepted++;
        }
      }
      skip = 0;

      if (i < page.refs.length) {
        next = { bm, skip: i }; // the limit landed inside this page
        break;
      }
      if (accepted >= limit) {
        if (page.next) next = { bm: page.next, skip: 0 };
        break;
      }
      if (page.raw === 0 || !page.next) break;
      bm = page.next;
      stalePages = page.stale ? stalePages + 1 : 0;
      if (n === MAX_PAGES - 1 || stalePages >= MAX_STALE_PAGES) {
        next = { bm, skip: 0 };
        break;
      }
    }
    return { refs: out, ...(partial ? { partial } : {}), ...(next ? { next: encodeCursor({ ...(chosen ? { r: chosen.resource } : {}), ...next }) } : {}) };
  }

  // ---- pin links ----

  const navHeaders = { 'User-Agent': USER_AGENT, 'Accept-Language': locale };

  /** Follow a pin.it link by hand: https only, pin.it or Pinterest hosts only, 5 requests at most. */
  async function followShortLink(start: URL, capability: PinCapability, signal: AbortSignal | undefined): Promise<string> {
    // Every refusal here is final: a pin.it link is a Pinterest page, never an image.
    const dead = () => new RefusedError(`The short link ${start.href} did not lead to a pin`, { final: true });
    if (start.protocol !== 'https:') throw new RefusedError(`The short link ${start.href} must use https`, { final: true });
    let current = start;
    for (let n = 0; n < MAX_SHORT_LINK_REQUESTS; n++) {
      const res = await http.send(current.href, { redirect: 'manual', headers: navHeaders, signal }, 2);
      const location = res.headers.get('location');
      void res.body?.cancel().catch(() => {});
      if (res.status === 429) throw new SourceError(SOURCE, `${start.href} answered HTTP ${res.status}${waitText(res)}`, res.status);
      if (res.status < 300 || res.status >= 400 || !location) throw dead();

      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw dead();
      }
      if (next.protocol !== 'https:') {
        throw new RefusedError(`The short link ${start.href} redirects to a non-https address`, { final: true });
      }
      const host = next.hostname.toLowerCase();
      if (host !== 'pin.it' && !isPinterestHost(host)) {
        throw new RefusedError(`The short link ${start.href} redirects away from Pinterest (to ${host})`, { final: true });
      }
      const id = host === 'pin.it' ? undefined : pinIdIn(next, capability);
      if (id) return id;
      current = next;
    }
    throw dead();
  }

  async function pinId(input: string, capability: PinCapability, signal: AbortSignal | undefined): Promise<string> {
    const text = input.trim();
    if (/^\d+$/.test(text)) return text;
    if (/^e1_/i.test(text)) throw anonymousId(capability);
    const url = asUrl(text);
    if (!url) throw notAPin(`"${text}"`);
    const host = url.hostname.toLowerCase();
    if (host === 'pin.it') return followShortLink(url, capability, signal);
    if (!isPinterestHost(host)) throw notAPin(text);
    const id = pinIdIn(url, capability);
    if (!id) throw notAPin(text, true); // a Pinterest page that is not a pin (a board, a profile)
    return id;
  }

  // ---- downloads ----

  async function download(
    urls: string[],
    accept: (type: string, url: string, res: Response) => Error | undefined,
    limit: number,
    signal: AbortSignal | undefined
  ) {
    let last: SourceError | undefined;
    for (const url of urls) {
      const res = await http.send(
        url,
        {
          redirect: 'error',
          headers: { 'User-Agent': USER_AGENT, Accept: '*/*', 'Accept-Language': locale, Referer: `${ORIGIN}/` },
          signal,
        },
        1
      );
      if (!res.ok) {
        void res.body?.cancel().catch(() => {});
        last = new SourceError(SOURCE, `${url} answered HTTP ${res.status}${waitText(res)}`, res.status);
        continue;
      }
      const type = mimeOf(res);
      const problem = accept(type, url, res);
      if (problem) {
        void res.body?.cancel().catch(() => {});
        // a rendition that answers with the wrong kind of file is a failed rendition: try the next one
        if (!(problem instanceof SourceError)) throw problem;
        last = problem;
        continue;
      }
      return { bytes: await http.read(res, url, limit, signal), mimeType: type, url };
    }
    throw last ?? new SourceError(SOURCE, 'Nothing to download');
  }

  // ---- the Source ----

  const source: PinterestSource = {
    id: SOURCE,

    owns(input) {
      const host = asUrl(input.trim())?.hostname.toLowerCase();
      return host !== undefined && (host === 'pin.it' || isPinterestHost(host) || host.endsWith('.pinimg.com'));
    },

    prepare: ready,

    notice(): string | undefined {
      return dropped ? expired(where.file) : refusedChange?.why;
    },

    // Writes the env-var file when BOTTICELLI_PINTEREST_COOKIE_FILE is set (the user chose it), else the default cookie file.
    // A cancel (`signal`) at any point before the write saves nothing; the guard is released on every path.
    async login(o: LoginOptions = {}): Promise<string> {
      const signal = o.signal;
      if (signal?.aborted) throw new RefusedError(LOGIN_ABORTED);
      if (loggingIn) throw new RefusedError('A Pinterest login window is already open');
      loggingIn = true;
      try {
        const timeoutMs = opts.loginTimeoutMs ?? LOGIN_TIMEOUT_MS;
        const result = launchLoginBrowser
          ? await runLoginWindow({ launch: launchLoginBrowser, probe: probeLogin, timeoutMs, ...(signal ? { signal } : {}) })
          : ({ ok: false, reason: 'no-browser', detail: 'no browser launcher' } as const);
        // confirmed, but the call was cancelled meanwhile: the caller is gone, so nothing is saved
        if (signal?.aborted || (!result.ok && result.reason === 'aborted')) throw new RefusedError(LOGIN_ABORTED);
        if (!result.ok) {
          if (result.reason === 'cancelled')
            throw new RefusedError('The Pinterest login was cancelled: the window was closed before logging in. Nothing was saved.');
          if (result.reason === 'timeout')
            throw new RefusedError(
              `The Pinterest login timed out: no login within ${timeoutText(timeoutMs)}. Nothing was saved. Run \`login pinterest\` again.`
            );
          if (result.reason === 'unconfirmed')
            throw new RefusedError(
              'botticelli could not confirm the Pinterest login: Pinterest did not answer the check (its visual search endpoint may have changed). Nothing was saved. Run `health` to check the endpoints, then `login pinterest` again.'
            );
          throw new RefusedError(
            `No browser for the Pinterest login (${result.detail ?? 'none found'}): install Google Chrome, run npx playwright install chromium, or set BOTTICELLI_CHROME to a Chrome or Chromium executable. Or make the cookie file by hand (see the Login guide).`
          );
        }
        await writeCookieFile(where.file, netscapeOf(result.cookies));
        // The next call reads the new file: no restart, and no notice of an older login.
        forget();
        present = true;
        const ends = sessionExpiry(result.cookies);
        return ends
          ? `Logged in to Pinterest. The session is saved at ${where.file} (readable only by you) and expires on ${new Date(ends * 1000).toISOString().slice(0, 10)}.`
          : `Logged in to Pinterest. The session is saved at ${where.file} (readable only by you) and has no expiry date.`;
      } finally {
        loggingIn = false;
      }
    },

    // No argument: the only path it can delete is the default cookie file, fixed when the Source was made.
    async logout(): Promise<string> {
      if (where.from === 'env') {
        return `The Pinterest login comes from BOTTICELLI_PINTEREST_COOKIE_FILE (${where.file}). botticelli deleted nothing: remove that variable from the MCP config to log out.`;
      }
      const deleted = await removeCookieFile(where.file);
      forget();
      return deleted
        ? `Logged out of Pinterest: deleted ${where.file}. The next call is anonymous.`
        : `Not logged in to Pinterest: there is no cookie file at ${where.file}.`;
    },

    capabilities(): Capabilities {
      return { search: true, related: true, collection: true, get: true, visualSearch: present && !dropped };
    },

    whyNot(capability): string | undefined {
      if (present && !dropped) return undefined;
      if (capability === 'visualSearch') return dropped ? expired(where.file) : loginNeeded;
      if (capability !== 'related') return undefined;
      // `related` is on while logged out; what is off is chaining it from a result.
      const limit = 'logged out, it works only from a pin link or a numeric pin id, because logged-out results carry no pin id.';
      return dropped ? `${limit} ${expired(where.file)}` : `${limit} To start from a result, ${loginNeeded}`;
    },

    async search(query, pageOpts = {}) {
      const q = query.trim();
      if (!q) throw new RefusedError('A search needs a query');
      return walk({
        capability: 'search',
        vars: { query: q, query_uri: encodeURIComponent(q) },
        opts: pageOpts,
        defaultLimit: DEFAULT_LIMIT.search,
      });
    },

    async related(ref, pageOpts = {}) {
      const pin = await pinId(ref, 'related', pageOpts.signal);
      return walk({ capability: 'related', vars: { pin }, opts: pageOpts, defaultLimit: DEFAULT_LIMIT.related });
    },

    async visualSearch(ref, o: VisualSearchOptions = {}) {
      const { crop = FULL_IMAGE, ...pageOpts } = o;
      const problem = cropProblem(crop);
      if (problem) throw new RefusedError(problem);
      await ready();
      if (!session.loggedIn()) throw new CapabilityError(SOURCE, 'visualSearch', dropped ? expired(where.file) : loginNeeded);
      const pin = await pinId(ref, 'visualSearch', pageOpts.signal);
      return walk({
        capability: 'visual_search',
        vars: { pin, x: crop.x, y: crop.y, w: crop.w, h: crop.h },
        opts: pageOpts,
        defaultLimit: DEFAULT_LIMIT.visual_search,
      });
    },

    async get(ref, { signal }: ReadOptions = {}) {
      const pin = await pinId(ref, 'get', signal);
      const { reply } = await call('pin', { pin }, undefined, undefined, signal, (r) => {
        if (extractRefs(r.body, { byId: true }).refs.length === 0) throw new SourceError(SOURCE, 'PinResource: the answer holds no pin');
      });
      return extractRefs(reply.body, { byId: true }).refs[0]!;
    },

    async collection(input, pageOpts = {}): Promise<CollectionPage> {
      const board = parseBoard(input);
      const { reply } = await call('board_info', { username: board.username, slug: board.slug, board_path: board.path }, undefined, undefined, pageOpts.signal, (r) => {
        const data = isObj(r.body) && isObj(r.body.resource_response) ? r.body.resource_response.data : undefined;
        if (!isObj(data) || (typeof data.id !== 'string' && typeof data.id !== 'number')) {
          throw new SourceError(SOURCE, 'BoardResource: the answer holds no board');
        }
      });
      const data = (reply.body as { resource_response: { data: Record<string, unknown> } }).resource_response.data;
      const info: CollectionPage['collection'] = { url: `${ORIGIN}${board.path}` };
      const name = clip(tidy(data.name), CAPS.name);
      const description = clip(tidy(data.description), CAPS.collectionDescription);
      const owner = isObj(data.owner) ? tidy(data.owner.username) : undefined;
      const count = typeof data.pin_count === 'number' ? data.pin_count : undefined;
      if (name) info.name = name;
      if (description) info.description = description;
      if (count !== undefined) info.count = count;
      if (owner) info.owner = owner;

      const page = await walk({
        capability: 'board',
        vars: { username: board.username, slug: board.slug, board_path: board.path, board_id: String(data.id) },
        opts: pageOpts,
        defaultLimit: DEFAULT_LIMIT.board,
        expected: count,
        collection: name ? { name, url: info.url } : { url: info.url },
      });
      return { ...page, collection: info };
    },

    async health({ signal }: ReadOptions = {}): Promise<HealthReport> {
      const ask = { limit: HEALTH_LIMIT, signal };
      const checks: CapabilityHealth[] = [];
      let pin = HEALTH_PIN;
      checks.push(
        await check({
          capability: 'search',
          endpoint: 'search',
          run: async () => {
            const page = await source.search(HEALTH_QUERY, ask);
            const id = page.refs[0]?.id;
            if (id && /^\d+$/.test(id)) pin = id;
            return page.refs.length;
          },
          hunt: { capability: 'search', vars: { query: HEALTH_QUERY, query_uri: encodeURIComponent(HEALTH_QUERY) } },
          signal,
        })
      );
      checks.push(await check({ capability: 'get', endpoint: 'pin', run: async () => ((await source.get!(pin, { signal })) ? 1 : 0), signal }));
      checks.push(
        await check({
          capability: 'related',
          endpoint: 'related',
          run: async () => (await source.related!(pin, ask)).refs.length,
          hunt: { capability: 'related', vars: { pin } },
          signal,
        })
      );
      checks.push(
        await check({
          capability: 'collection',
          endpoint: 'board',
          run: async () => (await source.collection!(HEALTH_BOARD, ask)).refs.length,
          signal,
        })
      );
      if (source.capabilities().visualSearch) {
        checks.push(
          await check({
            capability: 'visualSearch',
            endpoint: 'visual_search',
            run: async () => (await source.visualSearch!(pin, ask)).refs.length,
            hunt: { capability: 'visual_search', vars: { pin, ...FULL_IMAGE } },
            signal,
          })
        );
      } else {
        checks.push({ capability: 'visualSearch', ok: false, skipped: NEEDS_LOGIN, ms: 0 });
      }
      return { source: SOURCE, login: await loginState(), checks };
    },

    async fetchImage(url, size, o = {}): Promise<FetchedImage> {
      const given = cdnUrl(url);
      return download(
        imageUrls(given, size),
        (type, at) => (type.startsWith('image/') ? undefined : new RefusedError(`${at} answered with ${type || 'no content type'}, not an image`)),
        IMAGE_LIMIT,
        o.signal
      );
    },

    async fetchVideo(url, o = {}): Promise<FetchedVideo> {
      const given = cdnUrl(url);
      if (given.pathname.endsWith('.m3u8')) {
        throw new RefusedError(`${url} is an HLS playlist. Pass a single-file MP4 or .cmfv rendition.`);
      }
      return download(
        videoUrls(given),
        (type, at, res) =>
          type.startsWith('video/')
            ? undefined
            : new SourceError(SOURCE, `${at} answered with ${type || 'no content type'}, not a video`, res.status),
        VIDEO_LIMIT,
        o.signal
      );
    },
  };

  return source;
}
