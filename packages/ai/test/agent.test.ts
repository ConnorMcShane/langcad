import { describe, expect, it } from 'vitest';
import {
  FakeProvider,
  LLMError,
  ToolRegistry,
  runAgent,
  textTurn,
  toolTurn,
  type AgentEvent,
  type AgentResult,
  type ToolCallRequest,
  type ToolExecutor,
  type ToolOutcome,
  type Message,
  FULL_CAPABILITIES,
} from '../src/index.js';

const setWidth = {
  name: 'set_width',
  description: 'Set the plate width in millimetres',
  inputSchema: {
    type: 'object',
    properties: { width: { type: 'number', exclusiveMinimum: 0 } },
    required: ['width'],
    additionalProperties: false,
  },
};

function registry(): ToolRegistry {
  const r = new ToolRegistry();
  r.register(setWidth);
  return r;
}

class RecordingExecutor implements ToolExecutor {
  calls: ToolCallRequest[] = [];
  signals: AbortSignal[] = [];
  constructor(private impl: (c: ToolCallRequest, s: AbortSignal) => Promise<ToolOutcome> = async () => ({ ok: true, content: [{ type: 'text', text: 'ok' }] })) {}
  async execute(call: ToolCallRequest, ctx: { signal: AbortSignal }): Promise<ToolOutcome> {
    this.calls.push(call);
    this.signals.push(ctx.signal);
    return this.impl(call, ctx.signal);
  }
}

const userMsg = (text: string): Message => ({ role: 'user', content: [{ type: 'text', text }] });

async function run(opts: Partial<Parameters<typeof runAgent>[0]> & { provider: FakeProvider; executor: ToolExecutor }) {
  const events: AgentEvent[] = [];
  const gen = runAgent({
    model: 'fake-model',
    tools: registry(),
    messages: [userMsg('make it 40 wide')],
    ...opts,
  });
  let result: AgentResult | undefined;
  for await (const ev of gen) {
    events.push(ev);
    if (ev.type === 'done') result = ev.result;
  }
  if (!result) throw new Error('agent did not finish with a done event');
  return { result, events };
}

function toolResultsIn(msgs: Message[]) {
  return msgs.flatMap((m) => m.content.filter((p) => p.type === 'tool_result'));
}

describe('agent loop', () => {
  it('completes a plain text turn in one step without tools', async () => {
    const provider = new FakeProvider([textTurn('Done.')]);
    const { result, events } = await run({ provider, executor: new RecordingExecutor() });
    expect(result.status).toBe('completed');
    expect(result.steps).toBe(1);
    expect(result.messages.at(-1)).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Done.' }] });
    expect(events.some((e) => e.type === 'stream')).toBe(true);
  });

  it('runs a validated tool call and returns its result to the model', async () => {
    const provider = new FakeProvider([
      toolTurn([{ callId: 'c1', name: 'set_width', args: '{"width":40}' }]),
      textTurn('Width set.'),
    ]);
    const exec = new RecordingExecutor();
    const { result } = await run({ provider, executor: exec });
    expect(result.status).toBe('completed');
    expect(result.steps).toBe(2);
    expect(exec.calls).toEqual([{ callId: 'c1', name: 'set_width', input: { width: 40 } }]);
    // The second request must carry the tool result back to the model.
    const second = provider.requests[1];
    expect(second?.messages.at(-1)).toEqual({
      role: 'tool',
      content: [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'ok' }] }],
    });
  });

  it('runs several calls from one turn in order, one at a time', async () => {
    const order: string[] = [];
    const provider = new FakeProvider([
      toolTurn([
        { callId: 'a', name: 'set_width', args: '{"width":1}' },
        { callId: 'b', name: 'set_width', args: '{"width":2}' },
        { callId: 'c', name: 'set_width', args: '{"width":3}' },
      ]),
      textTurn('ok'),
    ]);
    const exec = new RecordingExecutor(async (c) => {
      order.push(`start:${c.callId}`);
      await new Promise((r) => setTimeout(r, 1));
      order.push(`end:${c.callId}`);
      return { ok: true, content: [{ type: 'text', text: c.callId }] };
    });
    const { result } = await run({ provider, executor: exec });
    expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
    const results = toolResultsIn(result.messages);
    expect(results.map((r) => r.callId)).toEqual(['a', 'b', 'c']);
  });

  it('returns an unknown tool as an error to the model and never calls the executor', async () => {
    const provider = new FakeProvider([
      toolTurn([{ callId: 'x', name: 'delete_everything', args: '{}' }]),
      textTurn('Sorry, I will use set_width instead.'),
    ]);
    const exec = new RecordingExecutor();
    const { result } = await run({ provider, executor: exec });
    expect(exec.calls).toEqual([]);
    const [res] = toolResultsIn(result.messages);
    expect(res).toMatchObject({ isError: true });
    expect(JSON.stringify(res)).toContain('Unknown tool');
    expect(result.status).toBe('completed');
  });

  it('returns schema violations as tool errors without running the tool', async () => {
    const provider = new FakeProvider([
      toolTurn([{ callId: 'v', name: 'set_width', args: '{"width":"forty"}' }]),
      textTurn('Retrying.'),
    ]);
    const exec = new RecordingExecutor();
    const { result } = await run({ provider, executor: exec });
    expect(exec.calls).toEqual([]);
    const [res] = toolResultsIn(result.messages);
    expect(res).toMatchObject({ isError: true });
    expect(JSON.stringify(res)).toContain('$.width: expected number');
    expect(result.status).toBe('completed');
  });

  it('returns malformed JSON arguments as a tool error without running the tool', async () => {
    const provider = new FakeProvider([
      {
        events: [
          { type: 'tool_call_start', index: 1, callId: 'm', name: 'set_width' },
          { type: 'tool_call_args_delta', index: 1, callId: 'm', partialJson: '{"width": 4' },
          { type: 'tool_call_end', index: 1, callId: 'm', args: { ok: false, raw: '{"width": 4', reason: 'Unexpected end' } },
          { type: 'finish', reason: 'tool_calls' },
        ],
      },
      textTurn('Let me fix that.'),
    ]);
    const exec = new RecordingExecutor();
    const { result } = await run({ provider, executor: exec });
    expect(exec.calls).toEqual([]);
    const [res] = toolResultsIn(result.messages);
    expect(res).toMatchObject({ isError: true });
    expect(JSON.stringify(res)).toContain('not valid JSON');
  });

  it('turns an executor exception into a tool error and keeps going', async () => {
    const provider = new FakeProvider([
      toolTurn([{ callId: 'e', name: 'set_width', args: '{"width":5}' }]),
      textTurn('It failed, so I stopped.'),
    ]);
    const exec = new RecordingExecutor(async () => {
      throw new Error('kernel busy');
    });
    const { result } = await run({ provider, executor: exec });
    const [res] = toolResultsIn(result.messages);
    expect(res).toMatchObject({ isError: true });
    expect(JSON.stringify(res)).toContain('kernel busy');
    expect(result.status).toBe('completed');
  });

  it('returns a failed outcome from the executor as a tool error', async () => {
    const provider = new FakeProvider([toolTurn([{ callId: 'f', name: 'set_width', args: '{"width":5}' }]), textTurn('ok')]);
    const exec = new RecordingExecutor(async () => ({ ok: false, message: 'width would self-intersect' }));
    const { result } = await run({ provider, executor: exec });
    const [res] = toolResultsIn(result.messages);
    expect(res).toMatchObject({ isError: true, content: [{ type: 'text', text: 'width would self-intersect' }] });
  });

  it('enforces the step limit and reports step_limit', async () => {
    const provider = new FakeProvider([
      toolTurn([{ callId: '1', name: 'set_width', args: '{"width":1}' }]),
      toolTurn([{ callId: '2', name: 'set_width', args: '{"width":2}' }]),
      toolTurn([{ callId: '3', name: 'set_width', args: '{"width":3}' }]),
      toolTurn([{ callId: '4', name: 'set_width', args: '{"width":4}' }]),
    ]);
    const exec = new RecordingExecutor();
    const { result } = await run({ provider, executor: exec, maxSteps: 3 });
    expect(result.status).toBe('step_limit');
    expect(result.steps).toBe(3);
    expect(exec.calls.length).toBe(3);
    expect(provider.remainingTurns).toBe(1);
  });

  it('times out a tool that honours its abort and reports the timeout to the model', async () => {
    const provider = new FakeProvider([toolTurn([{ callId: 't', name: 'set_width', args: '{"width":9}' }]), textTurn('Timed out.')]);
    const exec = new RecordingExecutor(
      (_call, signal) =>
        new Promise<ToolOutcome>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
        }),
    );
    const { result } = await run({ provider, executor: exec, toolTimeoutMs: 20 });
    const [res] = toolResultsIn(result.messages);
    expect(JSON.stringify(res)).toContain('timed out after 20 ms');
    expect(result.status).toBe('completed');
  });

  it('stops the run as unsettled when a tool ignores its timeout, and never reports it as failed', async () => {
    const provider = new FakeProvider([toolTurn([{ callId: 't', name: 'set_width', args: '{"width":9}' }]), textTurn('never')]);
    const exec = new RecordingExecutor(() => new Promise<ToolOutcome>(() => undefined));
    const { result } = await run({ provider, executor: exec, toolTimeoutMs: 20, settleGraceMs: 20 });
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('tool_unsettled');
    expect(provider.remainingTurns).toBe(1);
  });

  it('cancels during a streaming turn and reports cancelled', async () => {
    const provider = new FakeProvider([{ events: [{ type: 'text_delta', index: 0, text: 'start' }], end: { kind: 'hang' } }]);
    const ac = new AbortController();
    const seen: string[] = [];
    const gen = runAgent({ provider, model: 'fake-model', tools: registry(), executor: new RecordingExecutor(), messages: [userMsg('hi')], signal: ac.signal });
    let final: AgentResult | undefined;
    for await (const ev of gen) {
      if (ev.type === 'stream') {
        seen.push(ev.event.type);
        setTimeout(() => ac.abort(), 5);
      }
      if (ev.type === 'done') final = ev.result;
    }
    expect(seen).toContain('text_delta');
    expect(final?.status).toBe('cancelled');
  });

  it('cancels during tool execution and passes the signal to the executor', async () => {
    const provider = new FakeProvider([toolTurn([{ callId: 'k', name: 'set_width', args: '{"width":2}' }]), textTurn('never')]);
    const ac = new AbortController();
    const exec = new RecordingExecutor((_c, s) =>
      new Promise<ToolOutcome>((_resolve, reject) => {
        s.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
        setTimeout(() => ac.abort(), 5);
      }),
    );
    const { result } = await run({ provider, executor: exec, signal: ac.signal });
    expect(result.status).toBe('cancelled');
    expect(exec.signals[0]?.aborted).toBe(true);
    expect(provider.remainingTurns).toBe(1); // the model was not called again
  });

  it('does nothing when the signal is already aborted', async () => {
    const provider = new FakeProvider([textTurn('unused')]);
    const ac = new AbortController();
    ac.abort();
    const { result } = await run({ provider, executor: new RecordingExecutor(), signal: ac.signal });
    expect(result.status).toBe('cancelled');
    expect(provider.requests.length).toBe(0);
  });

  it('reports a dropped stream as an error, not a completed reply', async () => {
    const provider = new FakeProvider([{ events: [{ type: 'text_delta', index: 0, text: 'partial' }], end: { kind: 'drop' } }]);
    const { result } = await run({ provider, executor: new RecordingExecutor() });
    expect(result.status).toBe('error');
    expect(result.error).toMatchObject({ code: 'connection' });
  });

  it('reports a stream error event as an error status', async () => {
    const err = new LLMError('overloaded', 'Overloaded', { provider: 'fake', retryable: true });
    const provider = new FakeProvider([{ events: [{ type: 'error', error: err }] }]);
    const { result } = await run({ provider, executor: new RecordingExecutor() });
    expect(result.status).toBe('error');
    expect(result.error).toBe(err);
  });

  it('reports a thrown provider exception as an error status', async () => {
    const provider = new FakeProvider([{ events: [], end: { kind: 'throw', error: new Error('socket hang up') } }]);
    const { result } = await run({ provider, executor: new RecordingExecutor() });
    expect(result.status).toBe('error');
    expect(result.error?.message).toBe('socket hang up');
  });

  it('refuses before any request when the model lacks a needed capability', async () => {
    const provider = new FakeProvider([textTurn('unused')], { ...FULL_CAPABILITIES, imageInput: false });
    const msgs: Message[] = [{ role: 'user', content: [{ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'AA==' } }] }];
    const { result } = await run({ provider, executor: new RecordingExecutor(), messages: msgs });
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('unsupported_capability');
    expect(provider.requests.length).toBe(0);
  });

  it('treats empty argument text as {} and validates it against the schema', async () => {
    const provider = new FakeProvider([toolTurn([{ callId: 'n', name: 'set_width', args: '' }]), textTurn('ok')]);
    const { result } = await run({ provider, executor: new RecordingExecutor() });
    const [res] = toolResultsIn(result.messages);
    expect(res).toMatchObject({ isError: true });
    expect(result.status).toBe('completed');
  });
});
