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
  timeoutMs: number;
  /** Mention the proxy variable in network errors when no proxy is configured. */
  proxyHint: boolean;
}

export interface Http {
  /**
   * One request with the default headers and the timeout. 429/5xx are retried `retries`
   * times; a failure without an HTTP status (DNS, reset, timeout) throws NetworkError at once.
   */
  request(url: string, init?: RequestInit, retries?: number): Promise<Response>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createHttp({ transport, locale, timeoutMs, proxyHint }: HttpOptions): Http {
  return {
    async request(url, init = {}, retries = 2) {
      for (let attempt = 0; ; attempt++) {
        let res: Response;
        try {
          res = await transport(url, {
            ...init,
            signal: AbortSignal.timeout(timeoutMs),
            headers: { 'User-Agent': USER_AGENT, 'Accept-Language': locale, ...(init.headers as Record<string, string> | undefined) },
          });
        } catch (err) {
          const cause = (err as { cause?: { message?: string } } | undefined)?.cause?.message;
          const reason = cause || (err instanceof Error ? err.message : String(err));
          const hint = proxyHint ? ' (if pinterest.com is blocked on your network, set BOTTICELLI_PROXY)' : '';
          throw new NetworkError(new URL(url).host, `Network error reaching ${new URL(url).host}: ${reason}${hint}`);
        }
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await res.body?.cancel();
          await sleep(1000 * (attempt + 1));
          continue;
        }
        return res;
      }
    },
  };
}
