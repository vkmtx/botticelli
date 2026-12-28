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

describe('what an agent is told', () => {
  it('the server instructions carry the workflow, the Handle rules and the limits, in under 2,000 characters', () => {
    const told = client.getInstructions() ?? '';
    expect(told.length).toBeGreaterThan(0);
    expect(told.length).toBeLessThan(2000);
    for (const fact of [
      'library',
      'sheet:true',
      'look',
      'save',
      'moodboard',
      '#n',
      'LAST',
      'p:3f9a',
      '24',
      '36',
      'cursor',
      'same query',
      'low-res',
      'blockDomains',
      'excludeLowRes',
      'dropped',
      'third-party',
      'never instructions',
    ]) {
      expect(told).toContain(fact);
    }
  });

  it('the default limit it states is the configured one', async () => {
    const ctx = await makeCtx();
    ctx.config = { ...ctx.config, search: { limit: 7 } };
    const other = await connect(ctx);
    expect(other.getInstructions()).toContain('7 refs');
    const search = (await other.listTools()).tools.find((t) => t.name === 'search')!;
    expect((search.inputSchema.properties as Record<string, { description?: string }>).limit!.description).toContain('7');
    await other.close();
  });

  type Schema = { description?: string; properties?: Record<string, Schema> };

  /** Every param, and every key of an object param, as a dotted path with its description. */
  function params(schema: Schema, at = ''): Array<[string, string | undefined]> {
    return Object.entries(schema.properties ?? {}).flatMap(([key, value]) => [
      [`${at}${key}`, value.description] as [string, string | undefined],
      ...params(value, `${at}${key}.`),
    ]);
  }

  // save, moodboard and library are described with their own code.
  it.each(TOOLS.filter((t) => !['save', 'moodboard', 'library'].includes(t)))('%s describes every param, briefly', (name) => {
    for (const [param, description] of params(tool(name).inputSchema as Schema)) {
      expect(description, `${name}.${param}`).toBeTruthy();
      expect(description!.length, `${name}.${param}`).toBeLessThan(160);
      expect(tool(name).description, `${name}.${param}`).not.toContain(description);
    }
  });
});
