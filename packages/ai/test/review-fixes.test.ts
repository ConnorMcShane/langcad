// Regression tests for the P6-01 review. Each one failed before its fix.
import { describe, expect, it } from 'vitest';
import {
  FakeProvider,
  StreamAccumulator,
  ToolRegistry,
  runAgent,
  textTurn,
  toolTurn,
  validateJson,
  type AgentResult,
  type ToolCallRequest,
  type ToolExecutor,
  type ToolOutcome,
} from '../src/index.js';

describe('schema lookups use own properties only (item 7)', () => {
  const schema = {
    type: 'object',
    properties: { width: { type: 'number' } },
    additionalProperties: false,
  } as const;

  it('rejects a key that only exists on Object.prototype', () => {
    const issues = validateJson(schema, JSON.parse('{"constructor": 1}'));
    expect(issues.map((i) => i.path)).toEqual(['$.constructor']);
  });

  it('does not treat inherited names as required properties', () => {
    const s = { type: 'object', properties: {}, required: ['toString'] };
    expect(validateJson(s, {}).map((i) => i.path)).toEqual(['$.toString']);
  });
});

describe('validated arguments are a fresh copy (item 7)', () => {
  it('returns a new object, not the caller input', () => {
    const r = new ToolRegistry();
    r.register({
      name: 'set_width',
      description: 'd',
      inputSchema: { type: 'object', properties: { width: { type: 'number' } }, required: ['width'] },
    });
    const input = JSON.parse('{"width": 3, "__proto__": {"polluted": true}}') as Record<string, unknown>;
    const res = r.validate('set_width', input as never);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.input).not.toBe(input);
    expect(Object.getPrototypeOf(res.input)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('tool calls never overlap (item 2)', () => {
  const tools = () => {
    const r = new ToolRegistry();
    r.register({
      name: 'set_width',
      description: 'd',
      inputSchema: { type: 'object', properties: { width: { type: 'number' } }, required: ['width'], additionalProperties: false },
    });
    return r;
  };

  it('waits for a timed-out call to settle, then reports its real outcome, before the next call', async () => {
    const order: string[] = [];
    let n = 0;
    const exec: ToolExecutor = {
      async execute(call: ToolCallRequest): Promise<ToolOutcome> {
        n += 1;
        const mine = n;
        order.push(`start${mine}:${call.input && JSON.stringify(call.input)}`);
        if (mine === 1) {
          // Ignores the abort signal and finishes after the timeout.
          await new Promise((r) => setTimeout(r, 80));
        }
        order.push(`end${mine}`);
        return { ok: true, content: [{ type: 'text', text: `done ${mine}` }] };
      },
    };
    const provider = new FakeProvider([
      toolTurn([{ callId: 'a', name: 'set_width', args: '{"width":1}' }]),
      toolTurn([{ callId: 'b', name: 'set_width', args: '{"width":2}' }]),
      textTurn('ok'),
    ]);
    let result: AgentResult | undefined;
    for await (const ev of runAgent({
      provider,
      model: 'fake-model',
      tools: tools(),
      executor: exec,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'go' }] }],
      toolTimeoutMs: 20,
    })) {
      if (ev.type === 'done') result = ev.result;
    }
    expect(order).toEqual(['start1:{"width":1}', 'end1', 'start2:{"width":2}', 'end2']);
    const first = provider.requests[1]?.messages.at(-1);
    expect(JSON.stringify(first)).toContain('done 1');
    expect(JSON.stringify(first)).not.toContain('timed out');
    expect(result?.status).toBe('completed');
  });

  it('stops with a clear error when a timed-out call never settles, and makes no further call', async () => {
    let calls = 0;
    const exec: ToolExecutor = {
      execute: () => {
        calls += 1;
        return new Promise<ToolOutcome>(() => undefined);
      },
    };
    const provider = new FakeProvider([
      toolTurn([{ callId: 'a', name: 'set_width', args: '{"width":1}' }]),
      toolTurn([{ callId: 'b', name: 'set_width', args: '{"width":2}' }]),
    ]);
    let result: AgentResult | undefined;
    for await (const ev of runAgent({
      provider,
      model: 'fake-model',
      tools: tools(),
      executor: exec,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'go' }] }],
      toolTimeoutMs: 20,
      settleGraceMs: 30,
    })) {
      if (ev.type === 'done') result = ev.result;
    }
    expect(calls).toBe(1);
    expect(result?.status).toBe('error');
    expect(result?.error?.code).toBe('tool_unsettled');
    expect(result?.error?.message).toContain('outcome is unknown');
    expect(provider.remainingTurns).toBe(1);
  });
});

describe('reasoning signatures round-trip (items 5 and 6)', () => {
  it('attaches a reasoning_signature event to its reasoning part, with the provider', () => {
    const acc = new StreamAccumulator('m');
    acc.push({ type: 'start', model: 'm' });
    acc.push({ type: 'reasoning_delta', index: 0, text: 'plan' });
    acc.push({ type: 'reasoning_signature', index: 0, signature: 'SIG-123', provider: 'anthropic' });
    acc.push({ type: 'text_delta', index: 1, text: 'answer' });
    acc.push({ type: 'finish', reason: 'stop' });
    expect(acc.result().message.content).toEqual([
      { type: 'reasoning', text: 'plan', signature: 'SIG-123', provider: 'anthropic' },
      { type: 'text', text: 'answer' },
    ]);
  });
});

describe('an unsettled tool hands its pending work to the caller (follow-up 5)', () => {
  it('returns the pending call, and its settled promise resolves when the executor finally finishes', async () => {
    const reg = new ToolRegistry();
    reg.register({
      name: 'set_width',
      description: 'd',
      inputSchema: { type: 'object', properties: { width: { type: 'number' } }, required: ['width'], additionalProperties: false },
    });
    let finish: ((o: ToolOutcome) => void) | undefined;
    const exec: ToolExecutor = { execute: () => new Promise<ToolOutcome>((r) => (finish = r)) };
    const provider = new FakeProvider([toolTurn([{ callId: 'a', name: 'set_width', args: '{"width":1}' }])]);
    let result: AgentResult | undefined;
    for await (const ev of runAgent({
      provider,
      model: 'fake-model',
      tools: reg,
      executor: exec,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'go' }] }],
      toolTimeoutMs: 10,
      settleGraceMs: 10,
    })) {
      if (ev.type === 'done') result = ev.result;
    }
    expect(result?.error?.code).toBe('tool_unsettled');
    const pending = result?.pendingTools ?? [];
    expect(pending.map((p) => [p.callId, p.name])).toEqual([['a', 'set_width']]);
    let settled = false;
    void pending[0]?.settled.then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    finish?.({ ok: true, content: [{ type: 'text', text: 'done late' }] });
    await pending[0]?.settled;
    expect(settled).toBe(true);
  });
});
