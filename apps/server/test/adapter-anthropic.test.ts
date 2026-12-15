import { describe, expect, it } from 'vitest';
import { collect, FULL_CAPABILITIES, StreamAccumulator, type LLMRequest, type LLMStreamEvent } from '@cad/ai';
import { createAnthropicProvider, toAnthropicBody, capabilitiesFromAnthropic } from '../src/adapters/anthropic.js';
import { loadConfig, DEFAULT_CONFIG_PATH } from '../src/config.js';
import { anthropicModelsEmpty, collectEvents, fakeKeys, fixture, hangingResponse, jsonResponse, scriptedFetch, sseResponse } from './helpers.js';

const KEY = 'sk-ant-test-KEY-0123456789';
const cfg = loadConfig(DEFAULT_CONFIG_PATH);
const base = { baseUrl: cfg.providers.anthropic.baseUrl, anthropicVersion: cfg.providers.anthropic.anthropicVersion };
const user = (text: string): LLMRequest['messages'][number] => ({ role: 'user', content: [{ type: 'text', text }] });

describe('anthropic: streamed replies', () => {
  it('streams text, usage and a finish reason', async () => {
    const { fetch, calls } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/text.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const res = await collect('claude-haiku-5-5', p.stream({ model: 'claude-haiku-5-5', messages: [user('width?')] }));
    expect(res.finish).toBe('stop');
    expect(res.message.content).toEqual([{ type: 'text', text: 'The plate is 40 mm wide.' }]);
    expect(res.usage).toEqual({ inputTokens: 25, outputTokens: 9 });
    // calls[0] is the models listing used for capabilities. calls[1] is the stream.
    expect(calls.map((c) => c.url)).toEqual([`${base.baseUrl}/v1/models?limit=100`, 'https://api.anthropic.com/v1/messages']);
    const post = calls[1];
    expect(post?.headers['x-api-key']).toBe(KEY);
    expect(post?.headers['anthropic-version']).toBe(cfg.providers.anthropic.anthropicVersion);
    expect(post?.body).toMatchObject({ model: 'claude-haiku-5-5', stream: true, max_tokens: 4096 });
    // The key is never placed in the body.
    expect(post?.rawBody).not.toContain(KEY);
  });

  it('assembles two tool calls whose arguments arrive in several fragments', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/two-tool-calls.sse'), { chunk: 11 })]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const res = await collect('claude-haiku-5-5', p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] }));
    expect(res.finish).toBe('tool_calls');
    expect(res.message.content).toEqual([
      { type: 'text', text: 'Setting two values.' },
      { type: 'tool_call', callId: 'toolu_A', name: 'set_width', input: { width: 40, units: 'mm' } },
      { type: 'tool_call', callId: 'toolu_B', name: 'set_hole', input: { diameter: 3.5 } },
    ]);
  });

  it('keeps malformed arguments visible and marks them, instead of dropping the call', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/malformed-args-max-tokens.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const acc = new StreamAccumulator('claude-haiku-5-5');
    for await (const e of p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] })) acc.push(e);
    const r = acc.result();
    expect(r.finish).toBe('length');
    expect(r.malformed.get('toolu_M')).toBe('{"width": 4');
    expect(r.message.content).toEqual([{ type: 'tool_call', callId: 'toolu_M', name: 'set_width', input: { INVALID_JSON: '{"width": 4' } }]);
  });

  it('reports a mid-stream overloaded_error as a retryable error with no finish', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/mid-stream-overloaded.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const events = await collectEvents(p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] }));
    const err = events.find((e) => e.type === 'error');
    expect(err && err.type === 'error' && err.error.code).toBe('overloaded');
    expect(err && err.type === 'error' && err.error.detail.retryable).toBe(true);
    expect(events.some((e) => e.type === 'finish')).toBe(false);
  });

  it('reports a dropped stream as a connection error', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/dropped.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    await expect(collect('claude-haiku-5-5', p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] }))).rejects.toMatchObject({ code: 'connection' });
  });

  it('cancels a hanging stream when the signal aborts', async () => {
    const ac = new AbortController();
    const { fetch } = scriptedFetch([anthropicModelsEmpty, (c) => hangingResponse(c.signal, fixture('anthropic/text.sse').split('\n\n')[0] + '\n\n')]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const seen: LLMStreamEvent[] = [];
    setTimeout(() => ac.abort(), 20);
    for await (const e of p.stream({ model: 'claude-haiku-5-5', messages: [user('go')], signal: ac.signal })) seen.push(e);
    const last = seen[seen.length - 1];
    expect(last).toMatchObject({ type: 'error', error: { code: 'cancelled' } });
  });
});

describe('anthropic: failures', () => {
  it('maps HTTP 529 to an overloaded error with the status and request type', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => jsonResponse(JSON.parse(fixture('anthropic/error-529.json')), 529, { 'request-id': 'req_123' })]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const events = await collectEvents(p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'overloaded', detail: { status: 529, providerType: 'overloaded_error', requestId: 'req_123', retryable: true } } });
  });

  it('scrubs the key if the provider ever echoes it in an error message', async () => {
    const echoed = 'sk-ant-test-FIXTURE-KEY-0001';
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => jsonResponse(JSON.parse(fixture('anthropic/error-401.json')), 401)]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: echoed }) });
    const events = await collectEvents(p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] }));
    const ev = events[0];
    expect(ev && ev.type === 'error' && ev.error.code).toBe('auth');
    expect(ev && ev.type === 'error' && ev.error.message).not.toContain(echoed);
    expect(JSON.stringify(events)).not.toContain(echoed);
  });

  it('makes no network call when no key is configured', async () => {
    const { fetch, calls } = scriptedFetch([]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({}) });
    const events = await collectEvents(p.stream({ model: 'claude-haiku-5-5', messages: [user('go')] }));
    expect(calls).toHaveLength(0);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'auth' } });
  });

  it('refuses images for a model whose listing says it has no image input, before any stream request', async () => {
    const models = { data: [{ id: 'claude-text-only', capabilities: { image_input: { supported: false }, structured_outputs: { supported: true } } }] };
    const { fetch, calls } = scriptedFetch([() => jsonResponse(models)]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const req: LLMRequest = {
      model: 'claude-text-only',
      messages: [{ role: 'user', content: [{ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'iVBORw0KGgo=' } }] }],
    };
    const events = await collectEvents(p.stream(req));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'unsupported_capability' } });
    expect(calls.map((c) => c.url)).toEqual([`${base.baseUrl}/v1/models?limit=100`]);
  });
});

describe('anthropic: outbound mapping and capabilities', () => {
  it('puts tool results in user-role blocks, keeps signed thinking, drops unsigned thinking', () => {
    const body = toAnthropicBody({
      model: 'claude-haiku-5-5',
      system: 'You are a CAD assistant.',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'plan', signature: 'SIG' },
            { type: 'reasoning', text: 'no signature' },
            { type: 'tool_call', callId: 'toolu_1', name: 'set_width', input: { width: 4 } },
          ],
        },
        {
          role: 'tool',
          content: [
            {
              type: 'tool_result',
              callId: 'toolu_1',
              isError: true,
              content: [{ type: 'text', text: 'too thin' }, { type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'AAA=' } }],
            },
          ],
        },
      ],
      toolChoice: { type: 'required' },
      parallelToolCalls: false,
      output: { kind: 'json_schema', name: 'plan', schema: { type: 'object' } },
      thinking: 'off',
    });
    const msgs = body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(msgs[1]?.content).toEqual([
      { type: 'thinking', thinking: 'plan', signature: 'SIG' },
      { type: 'tool_use', id: 'toolu_1', name: 'set_width', input: { width: 4 } },
    ]);
    expect(msgs[2]?.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true });
    expect(body.tool_choice).toEqual({ type: 'any', disable_parallel_tool_use: true });
    expect(body.output_config).toEqual({ format: { type: 'json_schema', schema: { type: 'object' } } });
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.system).toBe('You are a CAD assistant.');
  });

  it('maps the models listing to capabilities', () => {
    const caps = capabilitiesFromAnthropic({
      id: 'claude-haiku-5-5',
      max_input_tokens: 200000,
      capabilities: { image_input: { supported: true }, structured_outputs: { supported: true }, thinking: { supported: true } },
    });
    expect(caps).toMatchObject({ imageInput: true, structuredOutput: 'provider-strict', reasoningBlocks: true, contextWindowTokens: 200000 });
    expect(FULL_CAPABILITIES.tools).toBe(true);
  });

  it('lists models with provider-reported capabilities', async () => {
    const { fetch, calls } = scriptedFetch([
      () => jsonResponse({ data: [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', capabilities: { image_input: { supported: true } } }] }),
    ]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const models = await p.getModels();
    expect(models[0]).toMatchObject({ id: 'claude-haiku-5-5', displayName: 'Claude Haiku 5.5', capabilitySource: 'provider-reported' });
    expect(calls[0]?.headers['x-api-key']).toBe(KEY);
  });
});

describe('anthropic: review fixes', () => {
  it('never sends temperature on API version 2026-10-21 and tells the caller it was ignored (item 4)', async () => {
    const { fetch, calls } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/text.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const events = await collectEvents(p.stream({ model: 'claude-haiku-5-5', messages: [user('hi')], temperature: 0.2 }));
    expect(calls[1]?.body).not.toHaveProperty('temperature');
    expect(events).toContainEqual(expect.objectContaining({ type: 'notice', code: 'ignored_field' }));
    expect(JSON.stringify(events)).not.toContain(KEY);
  });

  it('keeps temperature only for a version before 2026-10-21', () => {
    const body = toAnthropicBody({ model: 'claude-haiku-5-5', messages: [user('hi')], temperature: 0.2 }, '2023-06-01');
    expect(body.temperature).toBe(0.2);
  });

  it('captures signature_delta and returns it on the thinking block (item 5)', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/thinking-signature.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const res = await collect('claude-haiku-5-5', p.stream({ model: 'claude-haiku-5-5', messages: [user('width?')], thinking: 'on' }));
    expect(res.message.content).toEqual([
      { type: 'reasoning', text: 'The width is 40.', signature: 'FIXTURE-SIG-0001', provider: 'anthropic' },
      { type: 'text', text: '40 mm.' },
    ]);
    const body = toAnthropicBody({
      model: 'claude-haiku-5-5',
      messages: [user('width?'), res.message, user('again')],
    });
    expect(JSON.stringify(body.messages)).toContain('"signature":"FIXTURE-SIG-0001"');
  });

  it('maps stop_reason model_context_window_exceeded to length (item 8)', async () => {
    const { fetch } = scriptedFetch([anthropicModelsEmpty, () => sseResponse(fixture('anthropic/context-window-exceeded.sse'))]);
    const p = createAnthropicProvider({ ...base, fetch, keys: fakeKeys({ anthropic: KEY }) });
    const events = await collectEvents(p.stream({ model: 'claude-haiku-5-5', messages: [user('long')] }));
    expect(events).toContainEqual({ type: 'finish', reason: 'length', rawReason: 'model_context_window_exceeded' });
  });
});
