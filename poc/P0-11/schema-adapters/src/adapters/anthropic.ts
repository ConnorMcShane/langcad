// Anthropic Messages API adapter.
// Wire shapes verified against platform.claude.com docs (streaming, messages, tool streaming, errors), 2026-12-14.
import type { ContentPart, FinishReason, LLMRequest, LLMStreamEvent, Message, ToolResultPart } from '../types.js';
import { LLMError } from '../types.js';
import { ArgAccumulator } from '../core.js';

// ---- Outbound: internal request -> Messages API body ----------------------------------------

type WireBlock = Record<string, unknown>;

function toWireBlock(p: ContentPart): WireBlock {
  switch (p.type) {
    case 'text':
      return { type: 'text', text: p.text };
    case 'image':
      return p.source.kind === 'base64'
        ? { type: 'image', source: { type: 'base64', media_type: p.source.mediaType, data: p.source.data } }
        : { type: 'image', source: { type: 'url', url: p.source.url } };
    case 'tool_call':
      return { type: 'tool_use', id: p.callId, name: p.name, input: p.input };
    case 'tool_result':
      return {
        type: 'tool_result',
        tool_use_id: p.callId,
        is_error: p.isError ?? false,
        content: p.content.map((c: ToolResultPart) => toWireBlock(c as ContentPart)),
      };
    case 'reasoning':
      // Thinking blocks must be passed back with their signature, unmodified.
      return p.signature !== undefined
        ? { type: 'thinking', thinking: p.text, signature: p.signature }
        : { type: 'text', text: p.text };
  }
}

// Awkward case 1: Anthropic has no 'tool' role. Tool results are user-role content blocks.
// Awkward case 2: consecutive same-role turns must be merged by us to keep the body tidy.
function toWireMessages(messages: Message[]): Array<{ role: 'user' | 'assistant'; content: WireBlock[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: WireBlock[] }> = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks = m.content.map(toWireBlock);
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  }
  return out;
}

export function toAnthropicBody(req: LLMRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxOutputTokens ?? 1024,
    messages: toWireMessages(req.messages),
    stream: true,
  };
  if (req.system) body.system = req.system;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
      ...(t.strict !== undefined ? { strict: t.strict } : {}),
      // Fine-grained streaming is a per-tool opt-in (verified in docs). We enable it on every tool.
      eager_input_streaming: true,
    }));
  }
  if (req.toolChoice) {
    const tc = req.toolChoice;
    // Anthropic names: auto | any (= our "required") | tool (named) | none.
    const wire = tc.type === 'required' ? { type: 'any' } : tc.type === 'tool' ? { type: 'tool', name: tc.name } : { type: tc.type };
    body.tool_choice = req.parallelToolCalls === false ? { ...wire, disable_parallel_tool_use: true } : wire;
  } else if (req.parallelToolCalls === false) {
    body.tool_choice = { type: 'auto', disable_parallel_tool_use: true };
  }
  if (req.output?.kind === 'json_schema') {
    body.output_config = { format: { type: 'json_schema', schema: req.output.schema } };
  }
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.thinking === 'off') body.thinking = { type: 'disabled' };
  return body;
}

// ---- Inbound: SSE events -> internal stream events -------------------------------------------

export type AnthropicEvent =
  | { type: 'message_start'; message: { id?: string; model?: string; usage?: { input_tokens?: number; output_tokens?: number } } }
  | { type: 'content_block_start'; index: number; content_block: { type: 'text' } | { type: 'thinking' } | { type: 'tool_use'; id: string; name: string } | { type: string } }
  | { type: 'content_block_delta'; index: number; delta: { type: 'text_delta'; text: string } | { type: 'input_json_delta'; partial_json: string } | { type: 'thinking_delta'; thinking: string } | { type: 'signature_delta' | 'citations_delta'; [k: string]: unknown } }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_delta'; delta: { stop_reason: string | null }; usage?: { output_tokens?: number } }
  | { type: 'message_stop' }
  | { type: 'ping' }
  | { type: 'error'; error: { type: string; message: string } };

const STOP_MAP: Record<string, FinishReason> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  tool_use: 'tool_calls',
  max_tokens: 'length',
  pause_turn: 'paused',
  refusal: 'refusal',
};

// Map Anthropic error.type to our code. Retry guidance follows the docs (429, 500, 529 retryable).
export function anthropicError(type: string, message: string, status?: number, requestId?: string): LLMError {
  const map: Record<string, { code: LLMError['code']; retryable: boolean }> = {
    invalid_request_error: { code: 'invalid_request', retryable: false },
    authentication_error: { code: 'auth', retryable: false },
    billing_error: { code: 'permission', retryable: false },
    permission_error: { code: 'permission', retryable: false },
    not_found_error: { code: 'not_found', retryable: false },
    request_too_large: { code: 'invalid_request', retryable: false },
    rate_limit_error: { code: 'rate_limited', retryable: true },
    api_error: { code: 'server', retryable: true },
    timeout_error: { code: 'timeout', retryable: true },
    overloaded_error: { code: 'overloaded', retryable: true },
  };
  const m = map[type] ?? { code: 'unknown' as const, retryable: false };
  return new LLMError(m.code, message, { provider: 'anthropic', status, providerType: type, requestId, retryable: m.retryable });
}

// Reducer over the event sequence. Tracks each content block by its index.
export async function* fromAnthropicEvents(
  events: AsyncIterable<AnthropicEvent>,
  requestId?: string,
): AsyncGenerator<LLMStreamEvent> {
  type Block = { kind: 'text' } | { kind: 'reasoning' } | { kind: 'tool'; callId: string; acc: ArgAccumulator } | { kind: 'other' };
  const blocks = new Map<number, Block>();
  let finish: FinishReason | undefined;
  let usage: { inputTokens?: number; outputTokens?: number } = {};
  for await (const ev of events) {
    switch (ev.type) {
      case 'message_start':
        yield { type: 'start', model: ev.message.model ?? 'unknown', requestId };
        if (ev.message.usage?.input_tokens !== undefined) usage.inputTokens = ev.message.usage.input_tokens;
        break;
      case 'content_block_start': {
        const cb = ev.content_block;
        if (cb.type === 'tool_use' && 'id' in cb) {
          blocks.set(ev.index, { kind: 'tool', callId: cb.id, acc: new ArgAccumulator() });
          yield { type: 'tool_call_start', index: ev.index, callId: cb.id, name: cb.name };
        } else if (cb.type === 'text') blocks.set(ev.index, { kind: 'text' });
        else if (cb.type === 'thinking') blocks.set(ev.index, { kind: 'reasoning' });
        else blocks.set(ev.index, { kind: 'other' });
        break;
      }
      case 'content_block_delta': {
        const d = ev.delta;
        const b = blocks.get(ev.index);
        if (d.type === 'text_delta') yield { type: 'text_delta', index: ev.index, text: d.text };
        else if (d.type === 'thinking_delta') yield { type: 'reasoning_delta', index: ev.index, text: d.thinking };
        else if (d.type === 'input_json_delta' && b?.kind === 'tool') {
          b.acc.append(d.partial_json);
          yield { type: 'tool_call_args_delta', index: ev.index, callId: b.callId, partialJson: d.partial_json };
        }
        // signature_delta and citations_delta carry no text for the internal model. Ignored here.
        break;
      }
      case 'content_block_stop': {
        const b = blocks.get(ev.index);
        if (b?.kind === 'tool') yield { type: 'tool_call_end', index: ev.index, callId: b.callId, args: b.acc.finish() };
        break;
      }
      case 'message_delta':
        if (ev.delta.stop_reason) finish = STOP_MAP[ev.delta.stop_reason] ?? 'stop';
        if (ev.usage?.output_tokens !== undefined) usage.outputTokens = ev.usage.output_tokens;
        yield { type: 'usage', ...usage };
        break;
      case 'message_stop':
        yield { type: 'finish', reason: finish ?? 'stop', rawReason: undefined };
        return;
      case 'ping':
        break;
      case 'error':
        // A mid-stream error event has no HTTP status. The SDK surfaces it as an exception.
        yield { type: 'error', error: anthropicError(ev.error.type, ev.error.message, undefined, requestId) };
        return;
    }
  }
}
