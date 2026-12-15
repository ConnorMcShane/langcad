// llama.cpp llama-server adapter, OpenAI-compatible /v1/chat/completions.
// Verified from the llama.cpp server README and source (tool and error names), 2026-12-14.
// Chunk shape follows the OpenAI Chat Completions format that llama-server mirrors. It is NOT yet
// checked against a live llama-server, because llama-server is not installed on this machine.
import type { ContentPart, FinishReason, LLMRequest, LLMStreamEvent, Message, ToolResultPart } from '../types.js';
import { LLMError } from '../types.js';
import { ArgAccumulator } from '../core.js';

// ---- Outbound -----------------------------------------------------------------------------------

type ChatMsg = Record<string, unknown>;

function userContent(parts: ContentPart[]): unknown {
  // Plain string when there is only text (widest compatibility), content-parts array otherwise.
  if (parts.every((p) => p.type === 'text')) return parts.map((p) => (p as { text: string }).text).join('\n');
  return parts.flatMap((p): unknown[] => {
    if (p.type === 'text') return [{ type: 'text', text: p.text }];
    if (p.type === 'image') {
      // llama.cpp accepts remote URL, base64 data URL, or local path. Only data URLs are sent here.
      const url = p.source.kind === 'base64' ? `data:${p.source.mediaType};base64,${p.source.data}` : p.source.url;
      return [{ type: 'image_url', image_url: { url } }];
    }
    return [];
  });
}

// Awkward case: a tool result is its own 'tool' message, one per call, each with tool_call_id.
// Assistant tool calls go in tool_calls[] with arguments as a JSON STRING (OpenAI shape).
export function toChatBody(req: LLMRequest): Record<string, unknown> {
  const messages: ChatMsg[] = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  for (const m of req.messages as Message[]) {
    if (m.role === 'tool') {
      for (const p of m.content) {
        if (p.type !== 'tool_result') continue;
        const text = p.content.filter((c): c is Extract<ToolResultPart, { type: 'text' }> => c.type === 'text').map((c) => c.text).join('\n');
        messages.push({ role: 'tool', tool_call_id: p.callId, content: text });
      }
    } else if (m.role === 'assistant') {
      const text = m.content.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('');
      const calls = m.content.filter((p) => p.type === 'tool_call') as Array<Extract<ContentPart, { type: 'tool_call' }>>;
      messages.push({
        role: 'assistant',
        content: text || null,
        ...(calls.length
          ? { tool_calls: calls.map((c) => ({ id: c.callId, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) }
          : {}),
      });
    } else {
      messages.push({ role: 'user', content: userContent(m.content) });
    }
  }
  const body: Record<string, unknown> = { model: req.model, messages, stream: true };
  if (req.maxOutputTokens !== undefined) body.max_tokens = req.maxOutputTokens;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  }
  if (req.toolChoice) {
    const tc = req.toolChoice;
    body.tool_choice = tc.type === 'tool' ? { type: 'function', function: { name: tc.name } } : tc.type;
  }
  if (req.parallelToolCalls !== undefined) body.parallel_tool_calls = req.parallelToolCalls;
  if (req.output?.kind === 'json_schema') {
    // Grammar-based. Silently dropped by llama.cpp when a tool grammar is active (see capabilities).
    body.response_format = { type: 'json_schema', json_schema: { name: req.output.name, schema: req.output.schema, strict: true } };
  }
  return body;
}

// ---- Inbound ------------------------------------------------------------------------------------

export interface ChatChunk {
  id?: string;
  model?: string;
  choices?: Array<{
    index?: number;
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{ index: number; id?: string; type?: string; function?: { name?: string; arguments?: string | Record<string, unknown> } }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { code?: number; message?: string; type?: string };
}

// llama.cpp error.type -> internal code. Status codes per the llama.cpp server error table.
export function llamaError(type: string | undefined, code: number | undefined, message: string, requestId?: string): LLMError {
  const table: Record<string, { code: LLMError['code']; retryable: boolean }> = {
    invalid_request_error: { code: 'invalid_request', retryable: false },
    authentication_error: { code: 'auth', retryable: false },
    permission_error: { code: 'permission', retryable: false },
    not_found_error: { code: 'not_found', retryable: false },
    not_supported_error: { code: 'unsupported_capability', retryable: false },
    exceed_context_size_error: { code: 'context_too_long', retryable: false },
    unavailable_error: { code: 'overloaded', retryable: true }, // 503 "Loading model" while the model loads
    server_error: { code: 'server', retryable: true },
  };
  const m = table[type ?? ''] ?? { code: 'unknown' as const, retryable: false };
  return new LLMError(m.code, message, { provider: 'llamacpp', status: code, providerType: type, requestId, retryable: m.retryable });
}

const FINISH: Record<string, FinishReason> = { stop: 'stop', tool_calls: 'tool_calls', length: 'length', content_filter: 'refusal' };

export async function* fromChatChunks(chunks: AsyncIterable<ChatChunk>, requestId?: string): AsyncGenerator<LLMStreamEvent> {
  // Tool calls are keyed by the delta's own `index`. Each call maps to one stream index.
  const calls = new Map<number, { callId: string; acc: ArgAccumulator; streamIndex: number }>();
  let nextIndex = 100; // tool calls use 100+; text uses 0. Keeps the two namespaces apart in the PoC.
  let started = false;
  let finish: FinishReason | undefined;
  let usage: { inputTokens?: number; outputTokens?: number } | undefined;
  for await (const chunk of chunks) {
    if (chunk.error) {
      yield { type: 'error', error: llamaError(chunk.error.type, chunk.error.code, chunk.error.message ?? 'llama.cpp error', requestId) };
      return;
    }
    if (!started) {
      started = true;
      yield { type: 'start', model: chunk.model ?? 'unknown', requestId };
    }
    for (const choice of chunk.choices ?? []) {
      const d = choice.delta ?? {};
      if (d.reasoning_content) yield { type: 'reasoning_delta', index: 1, text: d.reasoning_content };
      if (d.content) yield { type: 'text_delta', index: 0, text: d.content };
      for (const tc of d.tool_calls ?? []) {
        let c = calls.get(tc.index);
        if (!c) {
          if (!tc.id) continue; // a fragment before the call's id is not usable
          c = { callId: tc.id, acc: new ArgAccumulator(), streamIndex: nextIndex++ };
          calls.set(tc.index, c);
          yield { type: 'tool_call_start', index: c.streamIndex, callId: c.callId, name: tc.function?.name ?? '' };
        }
        const args = tc.function?.arguments;
        if (typeof args === 'string' && args.length) {
          c.acc.append(args);
          yield { type: 'tool_call_args_delta', index: c.streamIndex, callId: c.callId, partialJson: args };
        } else if (args && typeof args === 'object') {
          // Known variant: some builds send arguments as an object (llama.cpp issue #20198, closed 2026-03-08).
          const s = JSON.stringify(args);
          c.acc.append(s);
          yield { type: 'tool_call_args_delta', index: c.streamIndex, callId: c.callId, partialJson: s };
        }
      }
      if (choice.finish_reason) finish = FINISH[choice.finish_reason] ?? 'stop';
    }
    if (chunk.usage) usage = { inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens };
  }
  for (const c of calls.values()) yield { type: 'tool_call_end', index: c.streamIndex, callId: c.callId, args: c.acc.finish() };
  if (usage) yield { type: 'usage', ...usage };
  yield { type: 'finish', reason: finish ?? 'stop' };
}
