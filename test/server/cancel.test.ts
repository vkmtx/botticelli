// A cancelled or timed-out tool call stops working: the Source gets the call's signal, and nothing
// else starts once it has aborted.
import { existsSync } from 'node:fs';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadOptions } from '../../src/core/types.js';
import { cleanup, connect, fakeFrames, fakeSource, makeCtx, makeRef, makeVideoRef, seededImage } from './helpers.js';

afterEach(cleanup);

type Content = Array<{ type: string; text?: string }>;

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

/** Makes `target[method]` wait until `open()`, recording the signal each call got (its last argument). */
function hold<T extends object>(target: T, method: keyof T) {
  const signals: Array<AbortSignal | undefined> = [];
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const real = (target[method] as (...args: unknown[]) => Promise<unknown>).bind(target);
  target[method] = (async (...args: unknown[]) => {
    signals.push((args.at(-1) as ReadOptions | undefined)?.signal);
    await gate;
    return real(...args);
  }) as T[keyof T];
  return { signals, open };
}

/** Calls the tool, cancels it while `held` is waiting, then lets it go on and gives the server time to. */
async function cancelDuring(client: Client, name: string, args: Record<string, unknown>, held: ReturnType<typeof hold>, entered = 1) {
  const cancel = new AbortController();
  const call = client.callTool({ name, arguments: args }, undefined, { signal: cancel.signal }).catch(() => 'cancelled');
  await vi.waitFor(() => expect(held.signals).toHaveLength(entered));
  cancel.abort();
  await call;
  await settle();
  held.open();
  await settle();
  for (const signal of held.signals) expect(signal?.aborted, `${name}: the Source got the call's signal`).toBe(true);
}

const keys = (n: number) => Array.from({ length: n }, (_, i) => makeRef(`r${i}`));

describe('a cancelled list call', () => {
  it('during the search: no thumbnail is fetched, the page is not cached and the numbering stays', async () => {
    const source = fakeSource([], { byQuery: { before: [makeRef('old')], cut: [makeRef('new')] } });
    const client = await connect(await makeCtx({ sources: [source] }));
    const before = await client.callTool({ name: 'search', arguments: { query: 'before' } });
    const stable = JSON.parse((before.content as Content)[0]!.text!).refs[0].stable as string;
    const fetched = source.calls.fetchImage.length;
    const held = hold(source, 'search');

    await cancelDuring(client, 'search', { query: 'cut' }, held);

    expect(source.calls.fetchImage).toHaveLength(fetched);
    // #1 still names what the client was last shown.
    const first = await client.callTool({ name: 'look', arguments: { refs: ['#1'] } });
    expect((first.content as Content)[0]!.text).toContain(stable);
    const searched = source.calls.search.length;
    await client.callTool({ name: 'search', arguments: { query: 'cut' } });
    expect(source.calls.search).toHaveLength(searched + 1);
  });

  it('while the Source is preparing: the search never starts', async () => {
    const source = fakeSource(keys(2), { prepare: async () => {} });
    const client = await connect(await makeCtx({ sources: [source] }));
    const held = hold(source, 'prepare');
    const cancel = new AbortController();
    const call = client.callTool({ name: 'search', arguments: { query: 'x' } }, undefined, { signal: cancel.signal }).catch(() => 'cancelled');
    await vi.waitFor(() => expect(held.signals).toHaveLength(1));
    cancel.abort();
    await call;
    await settle();
    held.open();
    await settle();
    expect(source.calls.search).toEqual([]);
  });

  it('during the thumbnails: the other workers stop and no refill is asked for', async () => {
    const refs = keys(20);
    const images = Object.fromEntries(refs.map((r) => [r.imageUrl, seededImage('same')]));
    const source = fakeSource(refs, { images });
    const client = await connect(await makeCtx({ sources: [source] }));
    const held = hold(source, 'fetchImage');

    await cancelDuring(client, 'related', { ref: 'r0', limit: 10 }, held, 6);

    expect(held.signals).toHaveLength(6);
    expect(source.calls.related).toHaveLength(1);
  });

  it.each([
    ['related', { ref: 'r0' }, 'related'],
    ['collection', { url: 'https://www.pinterest.com/x/y/' }, 'collection'],
    ['visual_search', { ref: '777' }, 'visualSearch'],
  ] as const)('%s hands the Source the signal and fetches nothing after', async (tool, args, method) => {
    const source = fakeSource(keys(3), { capabilities: { visualSearch: true } });
    const client = await connect(await makeCtx({ sources: [source] }));
    const held = hold(source, method);
    await cancelDuring(client, tool, args, held);
    expect(source.calls.fetchImage).toEqual([]);
  });
});

describe('a cancelled inspect call', () => {
  const urls = ['https://i.example/a.jpg', 'https://i.example/b.jpg', 'https://i.example/c.jpg'];

  it('look starts no download past the 6 in flight', async () => {
    const source = fakeSource([]);
    const client = await connect(await makeCtx({ sources: [source] }));
    const held = hold(source, 'fetchImage');
    const refs = Array.from({ length: 9 }, (_, i) => `https://i.example/${i}.jpg`);
    await cancelDuring(client, 'look', { refs }, held, 6);
    expect(held.signals).toHaveLength(6);
  });

  it('look looks up no further ref and downloads nothing', async () => {
    const source = fakeSource([]);
    const client = await connect(await makeCtx({ sources: [source] }));
    const held = hold(source, 'get');
    await cancelDuring(client, 'look', { refs: urls }, held);
    expect(held.signals).toHaveLength(1);
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('palette looks up no further ref and fetches no thumbnail', async () => {
    const source = fakeSource(keys(3));
    const client = await connect(await makeCtx({ sources: [source] }));
    const held = hold(source, 'get');
    await cancelDuring(client, 'palette', { refs: ['r0', 'r1', 'r2'] }, held);
    expect(held.signals).toHaveLength(1);
    expect(source.calls.fetchImage).toEqual([]);
  });

  it('get hands the Source the signal', async () => {
    const source = fakeSource(keys(1));
    const client = await connect(await makeCtx({ sources: [source] }));
    await cancelDuring(client, 'get', { ref: 'r0' }, hold(source, 'get'));
  });

  it('frames fetches no video once cancelled during the lookup', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)]);
    const client = await connect(await makeCtx({ sources: [source], frames: fakeFrames() }));
    await cancelDuring(client, 'frames', { ref: 'clip' }, hold(source, 'get'));
    expect(source.calls.fetchVideo).toEqual([]);
  });

  it('frames measures and extracts nothing once cancelled during the download', async () => {
    const source = fakeSource([makeVideoRef('clip', 5)]);
    const frames = fakeFrames();
    const client = await connect(await makeCtx({ sources: [source], frames }));
    await cancelDuring(client, 'frames', { ref: 'clip' }, hold(source, 'fetchVideo' as keyof typeof source));
    expect([frames.calls.duration, frames.calls.extract]).toEqual([[], []]);
  });

  it('save starts no further download, and hands the Source the signal', async () => {
    const source = fakeSource(keys(3));
    const client = await connect(await makeCtx({ sources: [source] }));
    await client.callTool({ name: 'search', arguments: { query: 'x' } });
    const held = hold(source, 'fetchImage');
    await cancelDuring(client, 'save', { refs: ['#1', '#2', '#3'], board: 'x' }, held);
    expect(held.signals).toHaveLength(1);
  });

  it('save downloads nothing and writes nothing once cancelled during the lookup', async () => {
    const source = fakeSource(keys(2));
    const ctx = await makeCtx({ sources: [source] });
    const client = await connect(ctx);
    const held = hold(source, 'get');
    await cancelDuring(client, 'save', { refs: ['r0', 'r1'], board: 'x' }, held);
    expect(held.signals).toHaveLength(1);
    expect(source.calls.fetchImage).toEqual([]);
    expect(existsSync(ctx.root)).toBe(false);
  });

  it('health checks no further Source', async () => {
    const first = fakeSource([], { id: 'a', health: async () => ({ source: 'a', checks: [] }) });
    let second = 0;
    const next = fakeSource([], {
      id: 'b',
      health: async () => {
        second++;
        return { source: 'b', checks: [] };
      },
    });
    const client = await connect(await makeCtx({ sources: [first, next] }));
    await cancelDuring(client, 'health', {}, hold(first, 'health' as keyof typeof first));
    expect(second).toBe(0);
  });
});
