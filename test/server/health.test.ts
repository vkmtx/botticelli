import { afterEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { HealthReport } from '../../src/core/types.js';
import { cleanup, connect, fakeSource, makeCtx, makeRef } from './helpers.js';

afterEach(cleanup);

type Result = Awaited<ReturnType<Client['callTool']>>;
type Content = Array<{ type: string; text?: string }>;
const body = (r: Result) => JSON.parse((r.content as Content)[0]!.text!) as { sources: unknown[] };

const report: HealthReport = {
  source: 'pinterest',
  checks: [
    { capability: 'search', ok: true, endpoint: 'BaseSearchResource', ms: 12 },
    { capability: 'visualSearch', ok: false, skipped: 'needs a login', ms: 0 },
    { capability: 'related', ok: true, hunted: true, recovered: { resource: 'NewRelatedResource' }, ms: 900 },
  ],
};

describe('health tool', () => {
  it('reports what the Source answers', async () => {
    const source = fakeSource([makeRef('a')], { health: async () => report });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'health', arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(body(res).sources[0]).toEqual(report);
    await client.close();
  });

  it('says so when a Source has no health check', async () => {
    const source = fakeSource([makeRef('a')], { id: 'arena' });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'health', arguments: {} });
    expect(body(res).sources[0]).toEqual({ source: 'arena', status: 'no health check' });
    await client.close();
  });

  it('a Source whose check throws gets an error entry, not a failed call', async () => {
    const source = fakeSource([makeRef('a')], {
      health: async () => {
        throw new Error('boom');
      },
    });
    const client = await connect(await makeCtx({ sources: [source] }));
    const res = await client.callTool({ name: 'health', arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(body(res).sources[0]).toEqual({ source: 'pinterest', error: 'boom' });
    await client.close();
  });

  it('runs the Sources one at a time, in order', async () => {
    const order: string[] = [];
    const slow = (id: string, ms: number) =>
      fakeSource([], {
        id,
        health: async () => {
          order.push(`${id}:start`);
          await new Promise((r) => setTimeout(r, ms));
          order.push(`${id}:end`);
          return { source: id, checks: [] };
        },
      });
    const client = await connect(await makeCtx({ sources: [slow('a', 30), slow('b', 1)] }));
    const res = await client.callTool({ name: 'health', arguments: {} });
    expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
    expect(body(res).sources).toEqual([
      { source: 'a', checks: [] },
      { source: 'b', checks: [] },
    ]);
    await client.close();
  });

  it('is listed with the thirteen tools', async () => {
    const client = await connect(await makeCtx());
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toHaveLength(13);
    expect(names).toContain('health');
    await client.close();
  });
});
