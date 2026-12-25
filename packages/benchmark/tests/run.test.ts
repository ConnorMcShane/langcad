// The parts around the models, with a scripted model: nothing here needs a sign-in or a network.
import { afterAll, describe, expect, it } from 'vitest';
import type { Message } from '@cad/ai';
import { buildProgram, CadWorkbench, runDesignLoop, type DesignCall } from '@cad/engine';
import { createHeadlessEngine } from '@cad/engine/headless';
import { ToolServer } from '../src/run/tool-server';

const engine = createHeadlessEngine();
afterAll(() => engine.dispose());

const GOOD = 'model("P")\ns = sketch(on: XY) {\n  o = rect(center: (0, 0), size: (10, 10))\n}\nb = extrude(s, distance: 5)\n';
const BAD = GOOD.replace('distance: 5', 'distance: nothing');
const bench = (): CadWorkbench => new CadWorkbench({ source: () => '', build: (source) => buildProgram(engine, source) });
const write = (program: string): ReadonlyMap<string, DesignCall> => new Map([['c1', { name: 'write_model', input: { program } }]]);
const start: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'a block' }] }];

describe('the design loop', () => {
  it('sends the errors back when a model wants to finish on a failing build', async () => {
    const b = bench();
    const replies = [
      { ok: true, text: '', calls: write(BAD) },
      { ok: true, text: 'Done!', calls: new Map() },
      { ok: true, text: '', calls: write(GOOD) },
      { ok: true, text: 'Now it is done.', calls: new Map() },
    ];
    let nudges = 0;
    const end = await runDesignLoop({ messages: start, send: async (_m, round) => replies[round]!, open: () => b, images: false, keep: 1, maxRounds: 10, onNudge: () => nudges++ });
    expect(end).toMatchObject({ end: 'answered', rounds: 4, answer: 'Now it is done.' });
    expect(nudges).toBe(1);
    expect(b.lastGood?.trim()).toBe(GOOD.trim());
  });

  it('asks once about a motor that turns nothing, and takes the answer that follows', async () => {
    const heard: string[] = [];
    const replies = [
      { ok: true, text: '', calls: write(`${GOOD}m = motor("NEMA17", at: (0, 0, 60 mm), facing: Z)\n`) },
      { ok: true, text: 'The mount is ready.', calls: new Map() },
      { ok: true, text: 'Only a mount was asked for.', calls: new Map() },
    ];
    const end = await runDesignLoop({ messages: start, send: async (m, round) => (heard.push(JSON.stringify(m.at(-1))), replies[round]!), open: bench, images: false, keep: 1, maxRounds: 10 });
    expect(end).toMatchObject({ end: 'answered', rounds: 3, answer: 'Only a mount was asked for.' });
    expect(heard[2]).toContain('m turns nothing');
  });

  it('gives up nudging after three times', async () => {
    const end = await runDesignLoop({ messages: start, send: async (_m, round) => (round === 0 ? { ok: true, text: '', calls: write(BAD) } : { ok: true, text: 'Done', calls: new Map() }), open: bench, images: false, keep: 1, maxRounds: 30 });
    expect(end).toMatchObject({ end: 'answered', rounds: 5 });
  });

  it('builds a program that was written in the reply', async () => {
    const b = bench();
    const end = await runDesignLoop({ messages: start, send: async (_m, round) => ({ ok: true, text: round === 0 ? `Here:\n\`\`\`\n${GOOD}\`\`\`` : 'Done', calls: new Map() }), open: () => b, images: false, keep: 1, maxRounds: 10 });
    expect(end.end).toBe('answered');
    expect(b.buildCount).toBe(1);
  });

  it('ends when the service fails, when it is halted, and at the limit of rounds', async () => {
    const o = { messages: start, open: bench, images: false, keep: 1, maxRounds: 2 };
    expect((await runDesignLoop({ ...o, send: async () => ({ ok: false, text: '', calls: new Map() }) })).end).toBe('failed');
    expect((await runDesignLoop({ ...o, halted: () => true, send: async () => ({ ok: true, text: '', calls: write(GOOD) }) })).end).toBe('halted');
    expect((await runDesignLoop({ ...o, send: async () => ({ ok: true, text: '', calls: write(BAD) }) })).end).toBe('rounds');
  });
});

describe('the tool server', () => {
  it('offers the CAD tools and runs them on the workbench of the task', async () => {
    const server = new ToolServer();
    const url = await server.open();
    const ask = async (method: string, params?: unknown): Promise<{ result?: Record<string, unknown>; error?: unknown }> => (await (await fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()) as { result?: Record<string, unknown>; error?: unknown };
    try {
      expect((await ask('initialize', { protocolVersion: '2025-06-18' })).result).toMatchObject({ protocolVersion: '2025-06-18' });
      expect(((await ask('tools/list')).result!.tools as { name: string }[]).map((t) => t.name)).toEqual(CadWorkbench.tools({ recipes: false }).map((t) => t.name));
      expect((await ask('tools/call', { name: 'write_model', arguments: { program: GOOD } })).result).toMatchObject({ isError: true });
      const b = bench();
      server.use(b, false, () => undefined);
      expect(JSON.stringify((await ask('tools/call', { name: 'write_model', arguments: { program: GOOD } })).result)).toContain('BUILT');
      expect(b.lastGood?.trim()).toBe(GOOD.trim());
      expect((await ask('nothing')).error).toBeDefined();
      expect((await fetch(url)).status).toBe(405);
      expect((await fetch(url.slice(0, -4), { method: 'POST', body: '{}' })).status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
