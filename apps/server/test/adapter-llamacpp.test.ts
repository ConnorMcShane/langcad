import { describe, expect, it } from 'vitest';
import { collect, StreamAccumulator, type LLMRequest } from '@cad/ai';
import { createLlamaProvider, toChatBody, type LlamaModelInfo } from '../src/adapters/llamacpp.js';
import { collectEvents, fixture, hangingResponse, jsonResponse, scriptedFetch, sseResponse } from './helpers.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const fixtureJson = (name: string): unknown => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', name), 'utf8'));

const ENDPOINT = { baseUrl: 'http://127.0.0.1:8181', apiKey: 'local-run-key-0123456789abcdef' };
const models: LlamaModelInfo[] = [
  { id: 'gemma-4-e4b', displayName: 'Gemma', capabilities: { tools: true, parallelToolCalls: false, imageInput: true, reasoningBlocks: false, structuredOutput: 'grammar' } },
  { id: 'text-only', displayName: 'Text', capabilities: { tools: true, parallelToolCalls: false, imageInput: false, reasoningBlocks: false, structuredOutput: 'grammar' } },
  { id: 'thinker', displayName: 'Thinker', thinkingTokens: 4096, capabilities: { tools: true, parallelToolCalls: false, imageInput: false, reasoningBlocks: true, structuredOutput: 'grammar' } },
];
const user = (text: string): LLMRequest['messages'][number] => ({ role: 'user', content: [{ type: 'text', text }] });

const PROPS_ACCEPT = fixtureJson('llamacpp/props-reasoning-accepted.json');

// GET /props is answered here and kept out of the scripted sequence, so existing cases keep their order.
function provider(handlers: Parameters<typeof scriptedFetch>[0], ready = true, props: unknown = PROPS_ACCEPT) {
  const s = scriptedFetch(handlers);
  let propsCalls = 0;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/props')) {
      propsCalls += 1;
      if (props === 'error') throw new TypeError('connection refused');
      return jsonResponse(props);
    }
    return s.fetch(input, init);
  }) as typeof fetch;
  const p = createLlamaProvider({ fetch: fetchFn, endpoint: () => (ready ? ENDPOINT : undefined), models, contextSize: 16384 });
  return { ...s, p, propsCalls: () => propsCalls };
}

describe('llama.cpp: streams', () => {
  it('streams text and usage from the local endpoint with the run key', async () => {
    const { p, calls } = provider([() => sseResponse(fixture('llamacpp/text.sse'))]);
    const res = await collect('gemma-4-e4b', p.stream({ model: 'gemma-4-e4b', messages: [user('width?')] }));
    expect(res.finish).toBe('stop');
    expect(res.message.content).toEqual([{ type: 'text', text: 'The plate is 40 mm.' }]);
    expect(res.usage).toEqual({ inputTokens: 300, outputTokens: 12 });
    expect(calls[0]?.url).toBe('http://127.0.0.1:8181/v1/chat/completions');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${ENDPOINT.apiKey}`);
    expect(calls[0]?.rawBody).not.toContain(ENDPOINT.apiKey);
  });

  it('lets a model with a thinking limit think, with room for it on top of the reply', async () => {
    const ask = async (model: string): Promise<Record<string, unknown>> => {
      const { p, calls } = provider([() => sseResponse(fixture('llamacpp/text.sse'))]);
      await collect(model, p.stream({ model, messages: [user('width?')], maxOutputTokens: 4096, thinking: 'off' }));
      return JSON.parse(calls[0]!.rawBody as string) as Record<string, unknown>;
    };
    expect(await ask('thinker')).toMatchObject({ max_tokens: 8192, chat_template_kwargs: { enable_thinking: true } });
    expect(await ask('gemma-4-e4b')).toMatchObject({ max_tokens: 4096, chat_template_kwargs: { enable_thinking: false } });
  });

  it('assembles tool calls by index; accepts an object-valued arguments variant', async () => {
    const { p } = provider([() => sseResponse(fixture('llamacpp/tool-calls.sse'), { chunk: 13 })]);
    const res = await collect('gemma-4-e4b', p.stream({ model: 'gemma-4-e4b', messages: [user('go')] }));
    expect(res.finish).toBe('tool_calls');
    expect(res.message.content).toEqual([
      { type: 'text', text: 'Two edits.' },
      { type: 'tool_call', callId: 'call_1', name: 'set_width', input: { width: 40, units: 'mm' } },
      { type: 'tool_call', callId: 'call_2', name: 'set_hole', input: { diameter: 3.5 } },
    ]);
  });

  it('keeps truncated arguments as malformed', async () => {
    const { p } = provider([() => sseResponse(fixture('llamacpp/malformed-args.sse'))]);
    const acc = new StreamAccumulator('gemma-4-e4b');
    for await (const e of p.stream({ model: 'gemma-4-e4b', messages: [user('go')] })) acc.push(e);
    const r = acc.result();
    expect(r.malformed.get('call_9')).toBe('{"width":');
  });

  it('maps a context-size error chunk to context_too_long and does not retry it', async () => {
    const { p } = provider([() => sseResponse(fixture('llamacpp/context-error.sse'))]);
    const events = await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('go')] }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'context_too_long', detail: { retryable: false, providerType: 'exceed_context_size_error' } } });
  });

  it('reports a dropped stream as a connection error', async () => {
    const { p } = provider([() => sseResponse(fixture('llamacpp/dropped.sse'))]);
    await expect(collect('gemma-4-e4b', p.stream({ model: 'gemma-4-e4b', messages: [user('go')] }))).rejects.toMatchObject({ code: 'connection' });
  });

  it('cancels a hanging stream when the signal aborts', async () => {
    const ac = new AbortController();
    const { p } = provider([(c) => hangingResponse(c.signal, 'data: {"choices":[{"index":0,"delta":{"content":"x"}}]}\n\n')]);
    setTimeout(() => ac.abort(), 20);
    const events = await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('go')], signal: ac.signal }));
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'cancelled' } });
  });
});

describe('llama.cpp: failures and gates', () => {
  it('maps a 503 "Loading model" response to a retryable overloaded error', async () => {
    const { p } = provider([() => jsonResponse(JSON.parse(fixture('llamacpp/error-503-loading.json')), 503)]);
    const events = await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('go')] }));
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'overloaded', detail: { status: 503, retryable: true } } });
  });

  it('reports "not running" without a network call when the model is not ready', async () => {
    const { p, calls } = provider([], false);
    const events = await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('go')] }));
    expect(calls).toHaveLength(0);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'overloaded', message: expect.stringContaining('not running') } });
  });

  it('refuses an image for a text-only local model before sending anything', async () => {
    const { p, calls } = provider([]);
    const events = await collectEvents(
      p.stream({ model: 'text-only', messages: [{ role: 'user', content: [{ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'AAA=' } }] }] }),
    );
    expect(calls).toHaveLength(0);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'unsupported_capability' } });
  });

  it('lists the configured local models with their capabilities', async () => {
    const { p } = provider([]);
    const list = await p.getModels();
    expect(list.map((m) => m.id)).toEqual(['gemma-4-e4b', 'text-only', 'thinker']);
    expect(list[0]?.capabilities).toMatchObject({ imageInput: true, structuredOutput: 'grammar', contextWindowTokens: 16384 });
  });
});

describe('llama.cpp: outbound mapping', () => {
  it('uses JSON-string arguments, tool_call_id on results, and data-URL images', () => {
    const body = toChatBody({
      model: 'gemma-4-e4b',
      system: 'sys',
      messages: [
        { role: 'user', content: [{ type: 'image', source: { kind: 'base64', mediaType: 'image/jpeg', data: 'BBB=' } }, { type: 'text', text: 'what is this' }] },
        { role: 'assistant', content: [{ type: 'tool_call', callId: 'c1', name: 'x', input: { a: 2 } }] },
        { role: 'tool', content: [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'done' }] }] },
      ],
      output: { kind: 'json_schema', name: 'p', schema: { type: 'object' } },
    });
    const msgs = body.messages as Array<Record<string, unknown>>;
    expect(msgs[0]).toEqual({ role: 'system', content: 'sys' });
    expect(msgs[1]).toMatchObject({ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBB=' } }, { type: 'text', text: 'what is this' }] });
    expect(msgs[2]).toEqual({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{"a":2}' } }] });
    expect(msgs[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'done' });
    expect(body.response_format).toMatchObject({ type: 'json_schema' });
  });
});

describe('llama.cpp: token counts', () => {
  it('takes token counts from llama-server timings when the chunk has no usage object', async () => {
    const text = [
      'data: {"model":"gemma","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
      '',
      'data: {"model":"gemma","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"timings":{"prompt_n":21,"predicted_n":7,"predicted_per_second":30.5}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');
    const { p } = provider([() => sseResponse(text)]);
    const res = await collect('gemma-4-e4b', p.stream({ model: 'gemma-4-e4b', messages: [user('go')] }));
    expect(res.usage).toEqual({ inputTokens: 21, outputTokens: 7 });
  });
});

describe('llama.cpp: thinking control (review item 1)', () => {
  it('turns thinking off by default with reasoning_effort none and enable_thinking false', () => {
    const body = toChatBody({ model: 'gemma-4-e4b', messages: [user('hi')] });
    expect(body.reasoning_effort).toBe('none');
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it('sends enable_thinking true and no "none" effort when thinking is on', () => {
    const body = toChatBody({ model: 'gemma-4-e4b', messages: [user('hi')], thinking: 'on' });
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: true });
  });

  it('reports a turn that ends by length with only reasoning as output_budget_exhausted, not an empty answer', async () => {
    const sse = [
      'data: {"id":"x","model":"gemma","choices":[{"index":0,"delta":{"reasoning_content":"let me think about it"},"finish_reason":null}]}',
      '',
      'data: {"id":"x","model":"gemma","choices":[{"index":0,"delta":{},"finish_reason":"length"}]}',
      '',
      'data: [DONE]',
      '',
      '',
    ].join('\n');
    const { p } = provider([() => sseResponse(sse)]);
    const events = await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('hi')], maxOutputTokens: 20 }));
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.error.code).toBe('output_budget_exhausted');
    expect(events.some((e) => e.type === 'finish')).toBe(false);
  });
});

describe('llama.cpp: reasoning_effort follows the template (follow-up 2)', () => {
  it('omits reasoning_effort when the template rejects "none", and still sends enable_thinking false', async () => {
    const { p, calls } = provider([() => sseResponse(fixture('llamacpp/text.sse'))], true, fixtureJson('llamacpp/props-reasoning-rejected.json'));
    await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('hi')] }));
    expect(calls[0]?.body).not.toHaveProperty('reasoning_effort');
    expect(calls[0]?.body).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
  });

  it('sends reasoning_effort none when the template accepts it', async () => {
    const { p, calls } = provider([() => sseResponse(fixture('llamacpp/text.sse'))]);
    await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('hi')] }));
    expect(calls[0]?.body).toMatchObject({ reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } });
  });

  it('reads /props once per model start, not once per request', async () => {
    const { p, propsCalls } = provider([() => sseResponse(fixture('llamacpp/text.sse')), () => sseResponse(fixture('llamacpp/text.sse'))]);
    await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('one')] }));
    await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('two')] }));
    expect(propsCalls()).toBe(1);
  });

  it('still chats, sending reasoning_effort, when /props cannot be read', async () => {
    const { p, calls } = provider([() => sseResponse(fixture('llamacpp/text.sse'))], true, 'error');
    const events = await collectEvents(p.stream({ model: 'gemma-4-e4b', messages: [user('hi')] }));
    expect(events.some((e) => e.type === 'text_delta')).toBe(true);
    expect(calls[0]?.body).toMatchObject({ reasoning_effort: 'none' });
  });
});
