// The network layer of the Pinterest adapter: a default transport (undici, optional proxy)
// plus the rules every request obeys: time limits, retries and capped body reads.
// The environment variables it honours (BOTTICELLI_PROXY, BOTTICELLI_TIMEOUT_MS and the
// standard proxy variables) are documented in docs/configuration.md.
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import { NetworkError, RefusedError } from '../../core/errors.js';
import type { Transport } from '../../core/types.js';

/** Used when BOTTICELLI_TIMEOUT_MS is unset or not a wait a timer can hold. */
export const DEFAULT_TIMEOUT_MS = 20_000;
/** Timers count in 32 bits: a longer wait fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** The longest wait asked by a 429 that a call sits through. */
const MAX_RETRY_AFTER_MS = 10_000;

/** BOTTICELLI_PROXY wins over the standard variables. An empty value counts as unset. */
export function proxyFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.BOTTICELLI_PROXY || env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || undefined;
}

export function timeoutMs(): number {
  const ms = Number(process.env.BOTTICELLI_TIMEOUT_MS); // read per request
  return ms >= 1 && ms <= MAX_TIMER_MS ? ms : DEFAULT_TIMEOUT_MS;
}

/** Waits for `work`, or rejects with the signal's reason as soon as it aborts. `work` itself goes on: stopping it is its owner's job. */
export function abortable<T>(work: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Rejects with the signal's reason when it aborts first. */
export async function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await abortable(new Promise<void>((resolve) => (timer = setTimeout(resolve, ms))), signal);
  } finally {
    clearTimeout(timer);
  }
}

/** The wait a 429 asks for, in ms (`Retry-After` in seconds or as a date); 0 when it asks for none. */
function retryAfterMs(res: Response): number {
  const raw = res.status === 429 ? (res.headers.get('retry-after')?.trim() ?? '') : '';
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : /[a-z]/i.test(raw) ? Date.parse(raw) - Date.now() : 0;
  return Number.isNaN(ms) ? 0 : Math.max(ms, 0);
}

/** ` (Pinterest asks to wait 10 minutes…)`, to end an error message with; empty when the answer names no wait. */
export function waitText(res: Response): string {
  const s = Math.ceil(retryAfterMs(res) / 1000);
  if (s === 0) return '';
  const wait = s < 120 ? `${s} s` : s < 7200 ? `${Math.ceil(s / 60)} minutes` : s <= 86_400 ? `${Math.ceil(s / 3600)} hours` : 'more than a day';
  return ` (Pinterest asks to wait ${wait} before the next request)`;
}

/** undici's fetch, routed through the proxy when one is configured. */
export function defaultTransport(): Transport {
  let dispatcher: ProxyAgent | undefined;
  return (url, init) => {
    const proxy = proxyFromEnv();
    if (proxy) dispatcher ??= new ProxyAgent(proxy);
    const options = (proxy ? { ...init, dispatcher } : { ...init }) as Parameters<typeof undiciFetch>[1];
    return undiciFetch(url, options) as unknown as Promise<Response>;
  };
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

/** The useful reason of a failed fetch; undici hides it one level down, in `cause`. */
function reasonOf(err: unknown): string {
  const cause = (err as { cause?: { message?: unknown; code?: unknown } } | null)?.cause;
  if (typeof cause?.message === 'string' && cause.message) return cause.message;
  if (typeof cause?.code === 'string' && cause.code) return cause.code;
  return err instanceof Error ? err.message : String(err);
}

function unreachable(host: string, detail: string): NetworkError {
  const hint = proxyFromEnv() ? '' : ` (if ${host.replace(/^www\./, '')} is blocked on your network, set BOTTICELLI_PROXY)`;
  return new NetworkError(host, `Network error reaching ${host}: ${detail}${hint}`);
}

const asNetworkError = (err: unknown, host: string): Error =>
  err instanceof NetworkError || err instanceof RefusedError ? err : unreachable(host, reasonOf(err));

export interface Http {
  /**
   * One request. `retries` extra attempts are made on 429 and 5xx answers, waiting 1 s, 2 s… or as long
   * as a 429 asks, up to 10 s. A 429 that asks for longer is returned at once: `waitText` says how long.
   * Throws NetworkError when the host cannot be reached or stays silent past the timeout. `init.signal` is
   * the caller's cancel: it ends a request or a wait at once, with the signal's reason and never a NetworkError.
   */
  send(url: string, init?: RequestInit, retries?: number): Promise<Response>;
  /** The whole body. The timeout applies to the silence between chunks, not to the transfer. `signal` as in `send`. */
  read(res: Response, url: string, maxBytes?: number, signal?: AbortSignal): Promise<Uint8Array>;
}

export function createHttp(transport: Transport): Http {
  async function once(url: string, init: RequestInit | undefined): Promise<Response> {
    const host = hostOf(url);
    const ms = timeoutMs();
    const cancel = init?.signal;
    cancel?.throwIfAborted();
    const ctl = new AbortController();
    const signal = cancel ? AbortSignal.any([ctl.signal, cancel]) : ctl.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silent = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctl.abort();
        reject(unreachable(host, `no response within ${ms} ms`));
      }, ms);
    });
    try {
      return await abortable(Promise.race([transport(url, { ...init, signal }), silent]), cancel);
    } catch (err) {
      cancel?.throwIfAborted();
      throw asNetworkError(err, host);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Waits for one chunk; a stalled stream is cut and reported as a network failure. */
  async function chunk(reader: ReadableStreamDefaultReader<Uint8Array>, host: string, ms: number, signal?: AbortSignal) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(unreachable(host, `no data for ${ms} ms while reading the body`)), ms);
    });
    try {
      return await abortable(Promise.race([reader.read(), stalled]), signal);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async send(url, init, retries = 0) {
      for (let attempt = 0; ; attempt++) {
        const res = await once(url, init);
        const transient = res.status === 429 || res.status >= 500;
        const asked = retryAfterMs(res);
        if (!transient || attempt >= retries || asked > MAX_RETRY_AFTER_MS) return res;
        void res.body?.cancel().catch(() => {});
        await sleep(Math.max(1000 * 2 ** attempt, asked), init?.signal);
      }
    },

    async read(res, url, maxBytes = Infinity, signal) {
      const host = hostOf(url);
      const mb = (n: number) => Math.round(n / 1024 / 1024);
      const tooBig = () => new RefusedError(`${url} is over the ${mb(maxBytes)} MB limit`);
      const declared = Number(res.headers.get('content-length'));
      if (declared > maxBytes) {
        void res.body?.cancel().catch(() => {});
        throw tooBig();
      }
      if (!res.body) return new Uint8Array(0);

      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const step = await chunk(reader, host, timeoutMs(), signal);
          if (step.done) break;
          total += step.value.byteLength;
          if (total > maxBytes) throw tooBig();
          parts.push(step.value);
        }
      } catch (err) {
        void reader.cancel().catch(() => {});
        signal?.throwIfAborted();
        throw err instanceof RefusedError || err instanceof NetworkError
          ? err
          : unreachable(host, `the connection broke while reading the body (${reasonOf(err)})`);
      }

      const out = new Uint8Array(total);
      let at = 0;
      for (const part of parts) {
        out.set(part, at);
        at += part.byteLength;
      }
      return out;
    },
  };
}
