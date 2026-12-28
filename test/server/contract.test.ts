// What the client sees about the tools before it calls one: schemas, annotations, instructions.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, connect, fakeFrames, makeCtx } from './helpers.js';

const TOOLS = [
  'collection',
  'frames',
  'get',
  'health',
  'library',
  'login',
  'logout',
  'look',
  'moodboard',
  'palette',
  'related',
  'save',
  'search',
  'visual_search',
];

type Tool = Awaited<ReturnType<Client['listTools']>>['tools'][number];
type Content = Array<{ type: string; text?: string }>;

let client: Client;
let tools: Tool[];

beforeAll(async () => {
  client = await connect(await makeCtx({ frames: fakeFrames() }));
  tools = (await client.listTools()).tools;
});
afterAll(async () => {
  await client.close();
  await cleanup();
});

const tool = (name: string) => tools.find((t) => t.name === name)!;

describe('unknown params', () => {
  it('the list below is every tool', () => {
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
  });

  it.each(TOOLS)('%s refuses a top-level param it does not have', async (name) => {
    expect(tool(name).inputSchema.additionalProperties).toBe(false);
    const res = await client.callTool({ name, arguments: { bogus: 1 } });
    expect(res.isError).toBe(true);
    expect((res.content as Content)[0]!.text).toContain('Unrecognized key: "bogus"');
  });
});

describe('annotations', () => {
  const read = { readOnlyHint: true, openWorldHint: true };

  it.each(['search', 'look', 'related', 'visual_search', 'collection', 'get', 'palette', 'frames'])(
    '%s says it only reads',
    (name) => {
      expect(tool(name).annotations).toEqual(read);
    }
  );

  it('health says it may write (a repaired Candidate) but destroys nothing', () => {
    expect(tool('health').annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
  });
});
