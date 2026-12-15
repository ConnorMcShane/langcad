import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromResponsesEvents, toResponsesBody, type ResponsesEvent } from '../src/adapters/openai.js';
import { fromChatChunks, toChatBody, llamaError, type ChatChunk } from '../src/adapters/llamacpp.js';
import { collect, checkCapabilities } from '../src/core.js';
import type { LLMCapabilities, LLMRequest, LLMStreamEvent } from '../src/types.js';

async function* seq<T>(xs: T[]): AsyncGenerator<T> {
  for (const x of xs) yield x;
}

// ---- OpenAI Responses ---------------------------------------------------------------------------
// Event names from the function-calling and streaming guides. Field placement (output_index, item,
// delta, arguments) follows those guides. Exact payload shapes should be checked against a live call.

test('openai responses: two function calls stream arguments keyed by output_index', async () => {
  const evs: ResponsesEvent[] = [
    { type: 'response.created', response: { model: 'gpt-x' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'function_call', call_id: 'call_1', name: 'get_weather', arguments: '' } },
    { type: 'response.function_call_arguments.delta', output_index: 0, delta: '{"city":"Par' },
    { type: 'response.function_call_arguments.delta', output_index: 0, delta: 'is"}' },
    { type: 'response.function_call_arguments.done', output_index: 0, arguments: '{"city":"Paris"}' },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', call_id: 'call_2', name: 'get_weather', arguments: '' } },
    { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"city":"Rome"}' },
    { type: 'response.function_call_arguments.done', output_index: 1, arguments: '{"city":"Rome"}' },
    { type: 'response.completed', response: {} },
  ];
  const res = await collect('gpt-x', fromResponsesEvents(seq(evs)));
  assert.equal(res.finish, 'tool_calls');
  assert.deepEqual(
    res.message.content.map((p) => (p.type === 'tool_call' ? p.input : null)),
    [{ city: 'Paris' }, { city: 'Rome' }],
  );
});

test('openai responses: response.incomplete with max_output_tokens maps to length', async () => {
  const out: LLMStreamEvent[] = [];
  for await (const e of fromResponsesEvents(seq<ResponsesEvent>([{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }]))) out.push(e);
  assert.deepEqual(out, [{ type: 'finish', reason: 'length', rawReason: 'max_output_tokens' }]);
});

test('openai outbound: tool results become function_call_output items matched by call_id', () => {
  const req: LLMRequest = {
    model: 'gpt-x',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_call', callId: 'call_9', name: 'create_hole', input: { d: 5 } }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'call_9', content: [{ type: 'text', text: 'ok' }] }] },
    ],
    tools: [{ name: 'create_hole', description: 'hole', inputSchema: { type: 'object' }, strict: true }],
    output: { kind: 'json_schema', name: 'plan', schema: { type: 'object' } },
  };
  const body = toResponsesBody(req) as { input: Array<Record<string, unknown>>; text: { format: { strict: boolean } } };
  assert.deepEqual(body.input[0], { type: 'function_call', call_id: 'call_9', name: 'create_hole', arguments: '{"d":5}' });
  assert.deepEqual(body.input[1], { type: 'function_call_output', call_id: 'call_9', output: 'ok' });
  assert.equal(body.text.format.strict, true);
});

// ---- llama.cpp (OpenAI-compatible chat completions) ---------------------------------------------

test('llamacpp: streamed tool_calls by index reassemble, and an object-valued arguments variant is accepted', async () => {
  const chunks: ChatChunk[] = [
    { model: 'qwen', choices: [{ delta: { content: 'Plan:' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'create_sketch', arguments: '' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"plane":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"XY"}' } }] } }] },
    // Object-valued variant (issue #20198 behaviour, closed 2026-03-08). Must not crash.
    { choices: [{ delta: { tool_calls: [{ index: 1, id: 'c2', type: 'function', function: { name: 'add_constraint', arguments: { a: 1 } } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 300, completion_tokens: 42 } },
  ];
  const res = await collect('qwen', fromChatChunks(seq(chunks)));
  assert.equal(res.finish, 'tool_calls');
  assert.equal(res.usage?.outputTokens, 42);
  const calls = res.message.content.filter((p) => p.type === 'tool_call');
  assert.deepEqual(calls, [
    { type: 'tool_call', callId: 'c1', name: 'create_sketch', input: { plane: 'XY' } },
    { type: 'tool_call', callId: 'c2', name: 'add_constraint', input: { a: 1 } },
  ]);
});

test('llamacpp: error chunk maps exceed_context_size_error to context_too_long', async () => {
  const out: LLMStreamEvent[] = [];
  for await (const e of fromChatChunks(seq<ChatChunk>([{ error: { code: 400, type: 'exceed_context_size_error', message: 'too long' } }]))) out.push(e);
  assert.equal(out.length, 1);
  const first = out[0];
  assert.ok(first && first.type === 'error');
  assert.equal(first.error.code, 'context_too_long');
  assert.equal(first.error.detail.retryable, false);
});

test('llamacpp: 503 unavailable_error (model still loading) is retryable', () => {
  const e = llamaError('unavailable_error', 503, 'Loading model');
  assert.equal(e.code, 'overloaded');
  assert.equal(e.detail.retryable, true);
});

test('llamacpp outbound: assistant tool_calls use JSON-string arguments and tool messages carry tool_call_id', () => {
  const req: LLMRequest = {
    model: 'qwen',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_call', callId: 'c1', name: 'x', input: { a: 2 } }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'done' }] }] },
    ],
    output: { kind: 'json_schema', name: 'p', schema: { type: 'object' } },
  };
  const body = toChatBody(req) as { messages: Array<Record<string, unknown>>; response_format: { type: string } };
  assert.deepEqual(body.messages[0]?.tool_calls, [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{"a":2}' } }]);
  assert.deepEqual(body.messages[1], { role: 'tool', tool_call_id: 'c1', content: 'done' });
  assert.equal(body.response_format.type, 'json_schema');
});

// ---- Capability gate -----------------------------------------------------------------------------

const textOnlyWithTools: LLMCapabilities = {
  streaming: true,
  tools: true,
  parallelToolCalls: false,
  toolArgStreaming: true,
  toolChoice: { auto: true, required: true, named: true, none: true },
  structuredOutput: 'grammar',
  structuredOutputWithTools: false,
  imageInput: false,
  reasoningBlocks: false,
};

test('capability gate: image on a text-only model is rejected before any request', () => {
  const req: LLMRequest = {
    model: 'text-only',
    messages: [{ role: 'user', content: [{ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'AAAA' } }] }],
  };
  const errs = checkCapabilities(textOnlyWithTools, req, 'llamacpp');
  assert.equal(errs.length, 1);
  assert.equal(errs[0]?.code, 'unsupported_capability');
});

test('capability gate: schema constraint plus tools is rejected when the provider cannot combine them', () => {
  const req: LLMRequest = {
    model: 'qwen',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'plan' }] }],
    tools: [{ name: 't', description: 'd', inputSchema: { type: 'object' } }],
    output: { kind: 'json_schema', name: 'plan', schema: { type: 'object' } },
  };
  const errs = checkCapabilities(textOnlyWithTools, req, 'llamacpp');
  assert.ok(errs.some((e) => e.message.includes('cannot combine')));
});
