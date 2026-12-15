import { describe, expect, it } from 'vitest';
import { collect, type LLMRequest } from '@cad/ai';
import { createOpenAIProvider, toResponsesBody } from '../src/adapters/openai.js';
import { loadConfig, DEFAULT_CONFIG_PATH } from '../src/config.js';
import { collectEvents, fakeKeys, fixture, hangingResponse, jsonResponse, scriptedFetch, sseResponse } from './helpers.js';

const KEY = 'sk-proj-test-KEY-0123456789';
const base = { baseUrl: loadConfig(DEFAULT_CONFIG_PATH).providers.openai.baseUrl };
const user = (text: string): LLMRequest['messages'][number] => ({ role: 'user', content: [{ type: 'text', text }] });

describe('openai responses: streams', () => {
  it('streams text with usage and a stop finish', async () => {
    const { fetch, calls } = scriptedFetch([() => sseResponse(fixture('openai/text.sse'))]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: KEY }) });
    const res = await collect('gpt-5-mini', p.stream({ model: 'gpt-5-mini', messages: [user('width?')] }));
    expect(res.finish).toBe('stop');
    expect(res.message.content).toEqual([{ type: 'text', text: 'The plate is 40 mm.' }]);
    expect(res.usage).toEqual({ inputTokens: 30, outputTokens: 12 });
    expect(calls[0]?.url).toBe(`${base.baseUrl}/v1/responses`);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]?.body).toMatchObject({ stream: true, store: false });
    expect(calls[0]?.rawBody).not.toContain(KEY);
  });

  it('assembles two function calls keyed by output_index, with split arguments', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/two-function-calls.sse'), { chunk: 9 })]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: KEY }) });
    const res = await collect('gpt-5-mini', p.stream({ model: 'gpt-5-mini', messages: [user('go')] }));
    expect(res.finish).toBe('tool_calls');
    expect(res.message.content).toEqual([
      { type: 'tool_call', callId: 'call_A', name: 'set_width', input: { width: 40 } },
      { type: 'tool_call', callId: 'call_B', name: 'set_hole', input: { diameter: 3.5 } },
    ]);
  });

  it('maps response.incomplete with max_output_tokens to length', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/incomplete-max-tokens.sse'))]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: KEY }) });
    const res = await collect('gpt-5-mini', p.stream({ model: 'gpt-5-mini', messages: [user('go')] }));
    expect(res.finish).toBe('length');
  });

  it('reports response.failed as a server error', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/failed.sse'))]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: KEY }) });
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('go')] }));
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'server', message: expect.stringContaining('server had an error') } });
  });

  it('reports a dropped stream as a connection error', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/dropped.sse'))]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: KEY }) });
    await expect(collect('gpt-5-mini', p.stream({ model: 'gpt-5-mini', messages: [user('go')] }))).rejects.toMatchObject({ code: 'connection' });
  });

  it('cancels a hanging stream when the signal aborts', async () => {
    const ac = new AbortController();
    const { fetch } = scriptedFetch([(c) => hangingResponse(c.signal, 'event: response.created\ndata: {"type":"response.created","response":{"model":"gpt-5-mini"}}\n\n')]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: KEY }) });
    setTimeout(() => ac.abort(), 20);
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('go')], signal: ac.signal }));
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'cancelled' } });
  });
});

describe('openai responses: failures', () => {
  it('maps 429 rate_limit_exceeded and scrubs the key if it is echoed', async () => {
    const echoed = 'sk-proj-FIXTURE-KEY-0002';
    const { fetch } = scriptedFetch([() => jsonResponse(JSON.parse(fixture('openai/error-429.json')), 429)]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({ openai: echoed }) });
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('go')] }));
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'rate_limited', detail: { status: 429, retryable: true, providerType: 'rate_limit_exceeded' } } });
    expect(JSON.stringify(events)).not.toContain(echoed);
  });

  it('makes no network call when no key is configured', async () => {
    const { fetch, calls } = scriptedFetch([]);
    const p = createOpenAIProvider({ ...base, fetch, keys: fakeKeys({}) });
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('go')] }));
    expect(calls).toHaveLength(0);
    expect(events[0]).toMatchObject({ type: 'error', error: { code: 'auth' } });
  });
});

describe('openai responses: outbound mapping', () => {
  it('answers each call with a function_call_output matched by call_id, and sends images as data URLs', () => {
    const body = toResponsesBody({
      model: 'gpt-5-mini',
      system: 'CAD assistant',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'AAA=' } }] },
        { role: 'assistant', content: [{ type: 'tool_call', callId: 'call_9', name: 'set_width', input: { width: 4 } }] },
        {
          role: 'tool',
          content: [
            { type: 'tool_result', callId: 'call_9', content: [{ type: 'text', text: 'ok' }] },
            { type: 'tool_result', callId: 'call_10', isError: true, content: [{ type: 'text', text: 'bad' }] },
          ],
        },
      ],
      tools: [{ name: 'set_width', description: 'd', inputSchema: { type: 'object' } }],
      output: { kind: 'json_schema', name: 'plan', schema: { type: 'object' } },
    });
    const input = body.input as Array<Record<string, unknown>>;
    expect(input[0]).toEqual({
      role: 'user',
      content: [
        { type: 'input_text', text: 'look' },
        { type: 'input_image', image_url: 'data:image/png;base64,AAA=' },
      ],
    });
    expect(input[1]).toEqual({ type: 'function_call', call_id: 'call_9', name: 'set_width', arguments: '{"width":4}' });
    expect(input[2]).toEqual({ type: 'function_call_output', call_id: 'call_9', output: 'ok' });
    expect(input[3]).toEqual({ type: 'function_call_output', call_id: 'call_10', output: 'Error: bad' });
    expect(body.instructions).toBe('CAD assistant');
    expect(body.store).toBe(false);
    expect((body.tools as Array<{ strict: boolean }>)[0]?.strict).toBe(false);
    expect(body.text).toEqual({ format: { type: 'json_schema', name: 'plan', schema: { type: 'object' }, strict: true } });
  });
});

describe('openai: review fixes', () => {
  const sig = JSON.stringify({ type: 'reasoning', id: 'rs_fixture_1', summary: [], encrypted_content: 'FIXTURE-ENC-0001' });

  it('stores reasoning items with encrypted_content from the stream (item 6)', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/reasoning-items.sse'))]);
    const p = createOpenAIProvider({ fetch, keys: fakeKeys({ openai: 'sk-test-KEY-0123456789abcdef' }), baseUrl: 'https://api.openai.com' });
    const res = await collect('gpt-5-mini', p.stream({ model: 'gpt-5-mini', messages: [user('width?')] }));
    const reasoning = res.message.content.find((c) => c.type === 'reasoning');
    expect(reasoning).toMatchObject({ type: 'reasoning', provider: 'openai' });
    expect(JSON.parse((reasoning as { signature: string }).signature)).toMatchObject({ id: 'rs_fixture_1', encrypted_content: 'FIXTURE-ENC-0001' });
  });

  it('sends the reasoning item back, before the function call, with store false (item 6)', () => {
    const body = toResponsesBody({
      model: 'gpt-5-mini',
      messages: [
        user('width?'),
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: '', provider: 'openai', signature: sig },
            { type: 'tool_call', callId: 'call_fixture_1', name: 'set_width', input: { width: 40 } },
          ],
        },
        { role: 'tool', content: [{ type: 'tool_result', callId: 'call_fixture_1', content: [{ type: 'text', text: 'ok' }] }] },
      ],
    });
    expect(body.store).toBe(false);
    const input = body.input as Array<Record<string, unknown>>;
    const types = input.map((i) => i.type ?? i.role);
    expect(types).toEqual(['user', 'reasoning', 'function_call', 'function_call_output']);
    expect(input[1]).toMatchObject({ type: 'reasoning', encrypted_content: 'FIXTURE-ENC-0001' });
  });

  it('drops a reasoning signature that is not a reasoning item or came from another provider', () => {
    const body = toResponsesBody({
      model: 'gpt-5-mini',
      messages: [
        user('hi'),
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'x', provider: 'openai', signature: '{"type":"function_call","id":"fc_1"}' },
            { type: 'reasoning', text: 'y', provider: 'anthropic', signature: sig },
            { type: 'text', text: 'answer' },
          ],
        },
      ],
    });
    const input = body.input as Array<Record<string, unknown>>;
    expect(JSON.stringify(input)).not.toContain('encrypted_content');
    expect(JSON.stringify(input)).not.toContain('"fc_1"');
  });

  it('maps incomplete reason content_filter to refusal (item 8)', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/content-filter-incomplete.sse'))]);
    const p = createOpenAIProvider({ fetch, keys: fakeKeys({ openai: 'sk-test-KEY-0123456789abcdef' }), baseUrl: 'https://api.openai.com' });
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('x')] }));
    expect(events).toContainEqual({ type: 'finish', reason: 'refusal', rawReason: 'content_filter' });
  });

  it('classifies an in-stream insufficient_quota as permission and not retryable (item 8)', async () => {
    const { fetch } = scriptedFetch([() => sseResponse(fixture('openai/insufficient-quota-failed.sse'))]);
    const p = createOpenAIProvider({ fetch, keys: fakeKeys({ openai: 'sk-test-KEY-0123456789abcdef' }), baseUrl: 'https://api.openai.com' });
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('x')] }));
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.error.code).toBe('permission');
    expect(err?.type === 'error' && err.error.detail.retryable).toBe(false);
  });

  it('reports a length stop with only reasoning as output_budget_exhausted (item 1)', async () => {
    const sse = [
      'event: response.created',
      'data: {"type":"response.created","response":{"id":"r","model":"gpt-5-mini","status":"in_progress"}}',
      '',
      'event: response.output_item.done',
      'data: {"type":"response.output_item.done","output_index":0,"item":{"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"E"}}',
      '',
      'event: response.incomplete',
      'data: {"type":"response.incomplete","response":{"id":"r","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}',
      '',
      '',
    ].join('\n');
    const { fetch } = scriptedFetch([() => sseResponse(sse)]);
    const p = createOpenAIProvider({ fetch, keys: fakeKeys({ openai: 'sk-test-KEY-0123456789abcdef' }), baseUrl: 'https://api.openai.com' });
    const events = await collectEvents(p.stream({ model: 'gpt-5-mini', messages: [user('x')], maxOutputTokens: 10 }));
    expect(events.find((e) => e.type === 'error' && e.error.code === 'output_budget_exhausted')).toBeDefined();
  });
});
