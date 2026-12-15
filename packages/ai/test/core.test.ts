import { describe, expect, it } from 'vitest';
import { ArgAccumulator, LLMError, StreamAccumulator, collect, type LLMStreamEvent } from '../src/index.js';

async function* seq(events: LLMStreamEvent[]): AsyncGenerator<LLMStreamEvent> {
  for (const e of events) yield e;
}

describe('ArgAccumulator', () => {
  it('joins fragments and parses once', () => {
    const a = new ArgAccumulator();
    a.append('{"w":');
    a.append('10}');
    expect(a.finish()).toEqual({ ok: true, input: { w: 10 } });
  });

  it('treats empty arguments as an empty object and keeps invalid text', () => {
    expect(new ArgAccumulator().finish()).toEqual({ ok: true, input: {} });
    const bad = new ArgAccumulator();
    bad.append('{"w": 1');
    const r = bad.finish();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.raw).toBe('{"w": 1');
  });
});

describe('StreamAccumulator / collect', () => {
  it('folds text, reasoning and two tool calls with split arguments in order', async () => {
    const res = await collect('m', seq([
      { type: 'start', model: 'm-1' },
      { type: 'reasoning_delta', index: 0, text: 'thinking' },
      { type: 'text_delta', index: 1, text: 'Plan: ' },
      { type: 'text_delta', index: 1, text: 'two calls' },
      { type: 'tool_call_start', index: 2, callId: 'c1', name: 'a' },
      { type: 'tool_call_args_delta', index: 2, callId: 'c1', partialJson: '{"x":' },
      { type: 'tool_call_args_delta', index: 2, callId: 'c1', partialJson: '1}' },
      { type: 'tool_call_end', index: 2, callId: 'c1', args: { ok: true, input: { x: 1 } } },
      { type: 'tool_call_start', index: 3, callId: 'c2', name: 'b' },
      { type: 'tool_call_args_delta', index: 3, callId: 'c2', partialJson: '{"y":"z"}' },
      { type: 'tool_call_end', index: 3, callId: 'c2', args: { ok: true, input: { y: 'z' } } },
      { type: 'usage', inputTokens: 5, outputTokens: 7 },
      { type: 'finish', reason: 'tool_calls' },
    ]));
    expect(res.model).toBe('m-1');
    expect(res.finish).toBe('tool_calls');
    expect(res.usage).toEqual({ inputTokens: 5, outputTokens: 7 });
    expect(res.message.content).toEqual([
      { type: 'reasoning', text: 'thinking' },
      { type: 'text', text: 'Plan: two calls' },
      { type: 'tool_call', callId: 'c1', name: 'a', input: { x: 1 } },
      { type: 'tool_call', callId: 'c2', name: 'b', input: { y: 'z' } },
    ]);
  });

  it('marks a call with invalid JSON as malformed and keeps the raw text', () => {
    const acc = new StreamAccumulator('m');
    acc.push({ type: 'tool_call_start', index: 1, callId: 'c1', name: 'a' });
    acc.push({ type: 'tool_call_args_delta', index: 1, callId: 'c1', partialJson: '{"x": ' });
    acc.push({ type: 'tool_call_end', index: 1, callId: 'c1', args: { ok: false, raw: '{"x": ', reason: 'bad' } });
    acc.push({ type: 'finish', reason: 'tool_calls' });
    const r = acc.result();
    expect(r.malformed.get('c1')).toBe('{"x": ');
    expect(r.message.content[0]).toEqual({ type: 'tool_call', callId: 'c1', name: 'a', input: { INVALID_JSON: '{"x": ' } });
  });

  it('treats a call still open at finish as malformed when its text is not JSON', async () => {
    const res = acc(seq([
      { type: 'tool_call_start', index: 1, callId: 'c1', name: 'a' },
      { type: 'tool_call_args_delta', index: 1, callId: 'c1', partialJson: '{"x"' },
      { type: 'finish', reason: 'length' },
    ]));
    const r = await res;
    expect(r.finish).toBe('length');
    expect(r.malformed.get('c1')).toBe('{"x"');
  });

  it('reports a dropped stream (no finish event) as a connection error', async () => {
    await expect(collect('m', seq([{ type: 'text_delta', index: 0, text: 'half' }]))).rejects.toMatchObject({
      code: 'connection',
      detail: { retryable: true },
    });
  });

  it('rethrows an error event as an LLMError', async () => {
    const err = new LLMError('overloaded', 'busy', { provider: 'fake', retryable: true });
    await expect(collect('m', seq([{ type: 'error', error: err }]))).rejects.toBe(err);
  });
});

async function acc(events: AsyncIterable<LLMStreamEvent>) {
  const a = new StreamAccumulator('m');
  for await (const e of events) a.push(e);
  return a.result();
}
