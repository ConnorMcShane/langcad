import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromAnthropicEvents, toAnthropicBody, anthropicError, type AnthropicEvent } from '../src/adapters/anthropic.js';
import { collect } from '../src/core.js';
import type { LLMRequest, LLMStreamEvent } from '../src/types.js';

async function* seq<T>(xs: T[]): AsyncGenerator<T> {
  for (const x of xs) yield x;
}

// Shape taken from the Streaming docs: two parallel tool_use blocks, input_json_delta fragments that are
// NOT valid JSON on their own, and stop_reason "tool_use".
const parallelToolUse: AnthropicEvent[] = [
  { type: 'message_start', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 25 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Checking two cities.' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_A', name: 'get_weather' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"location": "San Fra' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'ncisco, CA"}' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_B', name: 'get_weather' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"location":"Paris"}' } },
  { type: 'content_block_stop', index: 2 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 89 } },
  { type: 'message_stop' },
];

test('anthropic: parallel tool_use blocks are reassembled from fragments', async () => {
  const res = await collect('claude-haiku-5-5', fromAnthropicEvents(seq(parallelToolUse)));
  assert.equal(res.finish, 'tool_calls');
  const calls = res.message.content.filter((p) => p.type === 'tool_call');
  assert.deepEqual(calls, [
    { type: 'tool_call', callId: 'toolu_A', name: 'get_weather', input: { location: 'San Francisco, CA' } },
    { type: 'tool_call', callId: 'toolu_B', name: 'get_weather', input: { location: 'Paris' } },
  ]);
  assert.equal(res.message.content[0]?.type, 'text');
});

test('anthropic: max_tokens cut inside a tool argument keeps the call, marked invalid', async () => {
  const cut: AnthropicEvent[] = [
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_C', name: 'create_extrusion' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"profile":"sk' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
    { type: 'message_stop' },
  ];
  const res = await collect('m', fromAnthropicEvents(seq(cut)));
  assert.equal(res.finish, 'length');
  const call = res.message.content[0];
  assert.ok(call && call.type === 'tool_call');
  assert.deepEqual(call.input, { INVALID_JSON: '{"profile":"sk' });
});

test('anthropic: mid-stream overloaded_error becomes a retryable LLMError', async () => {
  const evs = seq<AnthropicEvent>([
    { type: 'message_start', message: { model: 'm' } },
    { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
  ]);
  const out: LLMStreamEvent[] = [];
  for await (const e of fromAnthropicEvents(evs)) out.push(e);
  const err = out.find((e) => e.type === 'error');
  assert.ok(err && err.type === 'error');
  assert.equal(err.error.code, 'overloaded');
  assert.equal(err.error.detail.retryable, true);
});

test('anthropic: HTTP error types map to internal codes and retry flags', () => {
  assert.equal(anthropicError('authentication_error', 'x', 401).code, 'auth');
  assert.equal(anthropicError('rate_limit_error', 'x', 429).detail.retryable, true);
  assert.equal(anthropicError('invalid_request_error', 'x', 400).detail.retryable, false);
  assert.equal(anthropicError('overloaded_error', 'x', 529).code, 'overloaded');
});

test('anthropic outbound: tool results move to a user turn, tool_choice required becomes any', () => {
  const req: LLMRequest = {
    model: 'claude-haiku-5-5',
    system: 'You edit a CAD model through tools.',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Add four holes' }] },
      { role: 'assistant', content: [{ type: 'tool_call', callId: 'toolu_1', name: 'get_feature_tree', input: {} }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'toolu_1', content: [{ type: 'text', text: '{"features":[]}' }] }] },
    ],
    tools: [{ name: 'get_feature_tree', description: 'List features', inputSchema: { type: 'object', properties: {} }, strict: true }],
    toolChoice: { type: 'required' },
    parallelToolCalls: false,
  };
  const body = toAnthropicBody(req) as { messages: Array<{ role: string; content: Array<{ type: string }> }>; tool_choice: unknown; tools: Array<{ eager_input_streaming?: boolean }> };
  assert.equal(body.messages.length, 3);
  assert.equal(body.messages[2]?.role, 'user');
  assert.equal(body.messages[2]?.content[0]?.type, 'tool_result');
  assert.deepEqual(body.tool_choice, { type: 'any', disable_parallel_tool_use: true });
  assert.equal(body.tools[0]?.eager_input_streaming, true);
});

test('anthropic outbound: consecutive same-role turns are merged', () => {
  const req: LLMRequest = {
    model: 'm',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'a' }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: 'x', content: [{ type: 'text', text: 'r' }] }] },
    ],
  };
  const body = toAnthropicBody(req) as { messages: unknown[] };
  assert.equal(body.messages.length, 1);
});

test('anthropic outbound: reasoning with signature is passed back unchanged', () => {
  const req: LLMRequest = {
    model: 'm',
    messages: [{ role: 'assistant', content: [{ type: 'reasoning', text: 'thinking...', signature: 'SIG==' }, { type: 'text', text: 'ok' }] }],
  };
  const body = toAnthropicBody(req) as { messages: Array<{ content: unknown[] }> };
  assert.deepEqual(body.messages[0]?.content[0], { type: 'thinking', thinking: 'thinking...', signature: 'SIG==' });
});
