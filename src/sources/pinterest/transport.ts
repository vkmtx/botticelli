// The network layer: undici fetch (optionally through a proxy), a timeout, retries on 429/5xx,
// and a NetworkError when the host cannot be reached at all.
import { fetch, ProxyAgent } from 'undici';
import { NetworkError } from '../../core/errors.js';
import type { Transport } from '../../core/types.js';

export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const DEFAULT_TIMEOUT_MS = 20_000;

/** `BOTTICELLI_PROXY`, then the usual proxy variables. Empty string when none is set. */
export function proxyFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.BOTTICELLI_PROXY || env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || '';
}

export function timeoutFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.BOTTICELLI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
}

/** undici's fetch, through the configured proxy when there is one. */
export function defaultTransport(env: NodeJS.ProcessEnv = process.env): Transport {
  const proxy = proxyFromEnv(env);
  const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;
  return (url, init) => fetch(url, { ...(init as object), dispatcher }) as unknown as Promise<Response>;
}

export interface HttpOptions {
  transport: Transport;
  locale: string;
  /**
   * Longest wait for response headers, and longest silence between body chunks. A download
   * may take far longer than this as long as bytes keep arriving.
   */
  timeoutMs: number;
  /** Mention the proxy variable in network errors when no proxy is configured. */
  proxyHint: boolean;
}

export interface Http {
  /**
   * One request with the default headers and the timeout. 429/5xx are retried `retries`
   * times. A failure without an HTTP status (DNS, reset, timeout, a body that stalls or is
   * cut) is a NetworkError, at once and also while the body is being read.
   */
  request(url: string, init?: RequestInit, retries?: number): Promise<Response>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const reasonOf = (err: unknown): string => {
  const cause = (err as { cause?: { message?: string } } | undefined)?.cause?.message;
  return cause || (err instanceof Error ? err.message : String(err));
};

/** Rejects after `ms`, until `done()` is called. */
function deadline(ms: number, what: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  return { promise, done: () => clearTimeout(timer) };
}

/**
 * Wraps a response so that reading its body fails with a NetworkError when no chunk arrives
 * for `timeoutMs` or the stream breaks. The timer only runs while a read is waiting.
 */
function guardBody(res: Response, abort: () => void, host: string, timeoutMs: number, hint: string): Response {
  if (!res.body) return res;
  const reader = res.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      const idle = deadline(timeoutMs, 'Reading the response');
      try {
        const { done, value } = await Promise.race([reader.read(), idle.promise]);
        if (done) ctl.close();
        else ctl.enqueue(value);
      } catch (err) {
        abort();
        reader.cancel().catch(() => {});
        ctl.error(new NetworkError(host, `Network error reading from ${host}: ${reasonOf(err)}${hint}`));
      } finally {
        idle.done();
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  const wrapped = new Response(stream, { status: res.status, statusText: res.statusText, headers: res.headers });
  Object.defineProperty(wrapped, 'url', { value: res.url });
  return wrapped;
}

export function createHttp({ transport, locale, timeoutMs, proxyHint }: HttpOptions): Http {
  return {
    async request(url, init = {}, retries = 2) {
      const host = new URL(url).host;
      const hint = proxyHint ? ' (if pinterest.com is blocked on your network, set BOTTICELLI_PROXY)' : '';
      for (let attempt = 0; ; attempt++) {
        const controller = new AbortController();
        const wait = deadline(timeoutMs, `Waiting for ${host}`);
        let res: Response;
        try {
          res = await Promise.race([
            transport(url, {
              ...init,
              signal: controller.signal,
              headers: { 'User-Agent': USER_AGENT, 'Accept-Language': locale, ...(init.headers as Record<string, string> | undefined) },
            }),
            wait.promise,
          ]);
        } catch (err) {
          controller.abort();
          throw new NetworkError(host, `Network error reaching ${host}: ${reasonOf(err)}${hint}`);
        } finally {
          wait.done();
        }
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await res.body?.cancel();
          await sleep(1000 * (attempt + 1));
          continue;
        }
        return guardBody(res, () => controller.abort(), host, timeoutMs, hint);
      }
    },
  };
}
