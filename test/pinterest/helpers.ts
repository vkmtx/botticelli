import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// biome-ignore lint/suspicious/noExplicitAny: fixture JSON is untyped; callers pass it to typed parsers
export const fixture = (name: string): any =>
  JSON.parse(fs.readFileSync(new URL(`../fixtures/pinterest/${name}`, import.meta.url), 'utf8'));

export const img = (hash: string, width = 1200, height = 1600) => ({
  url: `https://i.pinimg.com/originals/aa/bb/cc/${hash}.jpg`,
  width,
  height,
});

export const tmpFile = (name = 'endpoints.json') =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'botticelli-pin-')), 'nested', name);

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** `resource_response` wrapper the way Pinterest answers. */
export const rr = (data: unknown, bookmark?: string) => ({ resource_response: { data, bookmark } });

export const resourceName = (url: string) => new URL(url).pathname.split('/')[2] ?? '';
export const sentOptions = (url: string) => JSON.parse(new URL(url).searchParams.get('data') ?? '{}').options;

/** The public cursor: base64url(JSON { r?: resource that issued it (absent in older cursors), bm?: bookmark that fetches the page, skip: refs of it already returned }). */
export const encodeCursor = (c: { r?: string; bm?: string; skip: number }) => Buffer.from(JSON.stringify(c)).toString('base64url');
export const decodeCursor = (cursor: string | undefined) => JSON.parse(Buffer.from(cursor ?? '', 'base64url').toString('utf8'));
