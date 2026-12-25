// llama.cpp adapter: OpenAI-compatible POST /v1/chat/completions on the local llama-server (127.0.0.1 only).
// Chunk shape follows the OpenAI chat-completion stream that llama-server mirrors, and the error types
// listed in the llama.cpp server README and source (checked 2026-12). The endpoint and API key come from the
// llama manager, never from the browser. Shapes not yet confirmed on a live build are listed in the report.

import {
  checkCapabilities,
  collect,
  LLMError,
  type ContentPart,
  type FinishReason,
  type JsonValue,
  type LLMCapabilities,
  type LLMModel,
  type LLMProvider,
  type LLMRequest,
  type LLMStreamEvent,
  type Message,
  type ParsedArgs,
  type ToolResultPart,
} from '@cad/ai';
import type { SseMessage } from '../sse.js';
import { driveStream, httpError, jsonBody, readErrorBody, type StreamReducer } from './common.js';

type Wire = Record<string, unknown>;

// ---- Outbound -------------------------------------------------------------------------------------

const dataUrl = (s: { mediaType: string; data: string }) => `data:${s.mediaType};base64,${s.data}`;

function userContent(parts: ContentPart[]): unknown {
  if (parts.every((p) => p.type === 'text')) return parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  const out: Wire[] = [];
  for (const p of parts) {
    if (p.type === 'text') out.push({ type: 'text', text: p.text });
    else if (p.type === 'image') out.push({ type: 'image_url', image_url: { url: dataUrl(p.source) } });
  }
  return out;
}

export interface ChatBodyOptions {
  // The chat template raises an error for reasoning_effort "none" (GET /props, chat_template_caps).
  // In that case the field is omitted and enable_thinking false still turns thinking off.
  rejectsReasoningEffortNone?: boolean;
}

export function toChatBody(req: LLMRequest, opts: ChatBodyOptions = {}): Wire {
  const messages: Wire[] = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  for (const m of req.messages as Message[]) {
    if (m.role === 'tool') {
      const late: Wire[] = [];
      for (const p of m.content) {
        if (p.type !== 'tool_result') continue;
        const text = p.content
          .filter((c): c is Extract<ToolResultPart, { type: 'text' }> => c.type === 'text')
          .map((c) => c.text)
          .join('\n');
        messages.push({ role: 'tool', tool_call_id: p.callId, content: p.isError ? `Error: ${text}` : text });
        for (const c of p.content) if (c.type === 'image') late.push({ type: 'image_url', image_url: { url: dataUrl(c.source) } });
      }
      if (late.length) messages.push({ role: 'user', content: late });
    } else if (m.role === 'assistant') {
      const text = m.content.filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text').map((p) => p.text).join('');
      const calls = m.content.filter((p): p is Extract<ContentPart, { type: 'tool_call' }> => p.type === 'tool_call');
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
  const body: Wire = { model: req.model, messages, stream: true };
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
  // Local models default to thinking off: a reasoning model that thinks by default can spend the whole
  // output budget on reasoning and return no answer. reasoning_effort "none" and enable_thinking false are the
  // two switches llama-server documents (llama.cpp server README). Some templates reject "none", so it is
  // omitted for those; enable_thinking false is always sent. llama-server has no per-request reasoning budget
  // (--reasoning-budget is a server start flag), so max_tokens is shared by reasoning and answer.
  if (req.thinking === 'on') {
    body.chat_template_kwargs = { enable_thinking: true };
  } else {
    if (!opts.rejectsReasoningEffortNone) body.reasoning_effort = 'none';
    body.chat_template_kwargs = { enable_thinking: false };
  }
  if (req.output?.kind === 'json_schema') {
    // Grammar-based. llama.cpp drops this when a tool grammar is active, so the capability gate refuses that mix.
    body.response_format = { type: 'json_schema', json_schema: { name: req.output.name, schema: req.output.schema, strict: true } };
  }
  return body;
}

// ---- Inbound --------------------------------------------------------------------------------------

export const LLAMA_ERROR_TYPES: Record<string, { code: LLMError['code']; retryable: boolean }> = {
  invalid_request_error: { code: 'invalid_request', retryable: false },
  authentication_error: { code: 'auth', retryable: false },
  permission_error: { code: 'permission', retryable: false },
  not_found_error: { code: 'not_found', retryable: false },
  not_supported_error: { code: 'unsupported_capability', retryable: false },
  exceed_context_size_error: { code: 'context_too_long', retryable: false },
  unavailable_error: { code: 'overloaded', retryable: true }, // 503 "Loading model"
  server_error: { code: 'server', retryable: true },
};

const FINISH: Record<string, FinishReason> = { stop: 'stop', tool_calls: 'tool_calls', length: 'length', content_filter: 'refusal' };

interface OpenCall {
  streamIndex: number;
  callId: string;
  raw: string;
}

class ChatReducer implements StreamReducer {
  finished = false;
  private started = false;
  private calls = new Map<number, OpenCall>();
  private nextIndex = 100; // tool calls use 100 and up; text is 0 and reasoning is 1
  private finish: FinishReason | undefined;
  private rawFinish: string | undefined;
  private usage: { inputTokens?: number; outputTokens?: number } | undefined;
  private sawText = false;
  private sawReasoning = false;

  handle(msg: SseMessage): LLMStreamEvent[] {
    if (msg.data.trim() === '[DONE]') return this.close();
    let chunk: Record<string, unknown>;
    try {
      chunk = JSON.parse(msg.data) as Record<string, unknown>;
    } catch {
      return this.fail('server', 'the provider sent a chunk that is not JSON');
    }
    if (chunk.error && typeof chunk.error === 'object') {
      const e = chunk.error as { type?: string; code?: number; message?: string };
      const t = e.type ?? '';
      const m = LLAMA_ERROR_TYPES[t] ?? { code: 'unknown' as const, retryable: false };
      this.finished = true;
      const detail: { provider: 'llamacpp'; retryable: boolean; providerType?: string; status?: number } = { provider: 'llamacpp', retryable: m.retryable };
      if (t) detail.providerType = t;
      if (typeof e.code === 'number') detail.status = e.code;
      return [{ type: 'error', error: new LLMError(m.code, e.message ?? 'llama.cpp error', detail) }];
    }
    const out: LLMStreamEvent[] = [];
    if (!this.started) {
      this.started = true;
      out.push({ type: 'start', model: typeof chunk.model === 'string' ? chunk.model : 'local' });
    }
    const choices = Array.isArray(chunk.choices) ? (chunk.choices as Array<Record<string, unknown>>) : [];
    for (const choice of choices) {
      const d = (choice.delta ?? {}) as { content?: string | null; reasoning_content?: string | null; tool_calls?: Array<Record<string, unknown>> };
      if (typeof d.reasoning_content === 'string' && d.reasoning_content) {
        this.sawReasoning = true;
        out.push({ type: 'reasoning_delta', index: 1, text: d.reasoning_content });
      }
      if (typeof d.content === 'string' && d.content) {
        this.sawText = true;
        out.push({ type: 'text_delta', index: 0, text: d.content });
      }
      for (const tc of d.tool_calls ?? []) out.push(...this.toolDelta(tc));
      if (typeof choice.finish_reason === 'string') {
        this.finish = FINISH[choice.finish_reason] ?? 'stop';
        this.rawFinish = choice.finish_reason;
      }
    }
    const u = chunk.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    if (u) this.usage = { inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens };
    // llama-server also reports its own counts in "timings" on the final chunks. Use them when usage is absent.
    const t = chunk.timings as { prompt_n?: number; predicted_n?: number } | undefined;
    if (t && !u && (typeof t.prompt_n === "number" || typeof t.predicted_n === "number")) {
      this.usage = { inputTokens: t.prompt_n, outputTokens: t.predicted_n };
    }
    return out;
  }

  private toolDelta(tc: Record<string, unknown>): LLMStreamEvent[] {
    const key = Number(tc.index ?? 0);
    const fn = (tc.function ?? {}) as { name?: string; arguments?: unknown };
    const out: LLMStreamEvent[] = [];
    let c = this.calls.get(key);
    if (!c) {
      if (typeof tc.id !== 'string' || tc.id === '') return out; // a fragment before the id is not usable
      c = { streamIndex: this.nextIndex++, callId: tc.id, raw: '' };
      this.calls.set(key, c);
      out.push({ type: 'tool_call_start', index: c.streamIndex, callId: c.callId, name: typeof fn.name === 'string' ? fn.name : '' });
    }
    if (typeof fn.arguments === 'string' && fn.arguments !== '') {
      c.raw += fn.arguments;
      out.push({ type: 'tool_call_args_delta', index: c.streamIndex, callId: c.callId, partialJson: fn.arguments });
    } else if (fn.arguments && typeof fn.arguments === 'object') {
      // Some llama.cpp builds send an object here (issue #20198, closed). Accept it as the whole argument text.
      const s = JSON.stringify(fn.arguments);
      c.raw += s;
      out.push({ type: 'tool_call_args_delta', index: c.streamIndex, callId: c.callId, partialJson: s });
    }
    return out;
  }

  private close(): LLMStreamEvent[] {
    if (this.finished) return [];
    this.finished = true;
    const out: LLMStreamEvent[] = [];
    for (const c of this.calls.values()) out.push({ type: 'tool_call_end', index: c.streamIndex, callId: c.callId, args: parseArgs(c.raw) });
    this.calls.clear();
    if (this.usage) out.push({ type: 'usage', ...this.usage });
    // The output budget ran out inside reasoning: there is no answer and no tool call to act on.
    // Say so, instead of returning an empty answer.
    if (this.finish === 'length' && this.sawReasoning && !this.sawText && !out.some((e) => e.type === 'tool_call_end')) {
      out.push({
        type: 'error',
        error: new LLMError(
          'output_budget_exhausted',
          'the model used its whole output budget on reasoning and wrote no answer. Raise the output limit or turn thinking off.',
          { provider: 'llamacpp', retryable: false },
        ),
      });
      return out;
    }
    if (this.finish === undefined) {
      out.push({ type: 'error', error: new LLMError('connection', 'the stream ended before the model finished', { provider: 'llamacpp', retryable: true }) });
      return out;
    }
    out.push({ type: 'finish', reason: this.finish, ...(this.rawFinish ? { rawReason: this.rawFinish } : {}) });
    return out;
  }

  // A stream that ends with a finish_reason but no [DONE] is treated as complete.
  end(): LLMStreamEvent[] {
    if (this.finished) return [];
    if (this.finish !== undefined) return this.close();
    this.finished = true;
    return [{ type: 'error', error: new LLMError('connection', 'the stream ended before the model finished', { provider: 'llamacpp', retryable: true }) }];
  }

  private fail(code: LLMError['code'], message: string): LLMStreamEvent[] {
    this.finished = true;
    return [{ type: 'error', error: new LLMError(code, message, { provider: 'llamacpp', retryable: code === 'server' }) }];
  }
}

function parseArgs(raw: string): ParsedArgs {
  if (raw.trim() === '') return { ok: true, input: {} };
  try {
    return { ok: true, input: JSON.parse(raw) as JsonValue };
  } catch (e) {
    return { ok: false, raw, reason: (e as Error).message };
  }
}

export function createChatReducer(): StreamReducer {
  return new ChatReducer();
}

// ---- Provider -------------------------------------------------------------------------------------

export interface LlamaEndpoint {
  baseUrl: string; // http://127.0.0.1:<port>, from the manager
  apiKey: string; // the per-run key the manager generated
}

export interface LlamaModelInfo {
  id: string;
  displayName: string;
  /** Its own context length, when it differs from the others. */
  contextSize?: number;
  /** It always thinks, for at most so many tokens (config.ts). */
  thinkingTokens?: number;
  capabilities: { tools: boolean; parallelToolCalls: boolean; imageInput: boolean; reasoningBlocks: boolean; structuredOutput: 'grammar' | 'none' };
}

export interface LlamaDeps {
  fetch: typeof fetch;
  endpoint: () => LlamaEndpoint | undefined;
  models: LlamaModelInfo[];
  contextSize: number;
}

export function capabilitiesFor(m: LlamaModelInfo, contextSize: number): LLMCapabilities {
  return {
    streaming: true,
    tools: m.capabilities.tools,
    parallelToolCalls: m.capabilities.parallelToolCalls,
    toolArgStreaming: m.capabilities.tools,
    toolChoice: { auto: m.capabilities.tools, required: m.capabilities.tools, named: m.capabilities.tools, none: m.capabilities.tools },
    structuredOutput: m.capabilities.structuredOutput === 'grammar' ? 'grammar' : 'none',
    structuredOutputWithTools: false,
    imageInput: m.capabilities.imageInput,
    reasoningBlocks: m.capabilities.reasoningBlocks,
    contextWindowTokens: contextSize,
  };
}

// True only when the server says the chat template raises on reasoning_effort "none". Anything else is false.
export async function readRejectsNone(fetchFn: typeof fetch, ep: LlamaEndpoint): Promise<boolean> {
  try {
    const res = await fetchFn(`${ep.baseUrl}/props`, { method: 'GET', headers: { authorization: `Bearer ${ep.apiKey}`, accept: 'application/json' } });
    if (!res.ok) return false;
    const body = (await res.json()) as { chat_template_caps?: { reasoning_effort_rejected?: unknown } };
    const rejected = body.chat_template_caps?.reasoning_effort_rejected;
    return Array.isArray(rejected) && rejected.includes('none');
  } catch {
    return false;
  }
}

/** What a model that thinks is asked: with thinking on, and room for the thoughts on top of the reply. */
function withThinking(req: LLMRequest, m: LlamaModelInfo | undefined): LLMRequest {
  if (m?.thinkingTokens === undefined) return req;
  return { ...req, thinking: 'on', ...(req.maxOutputTokens !== undefined ? { maxOutputTokens: req.maxOutputTokens + m.thinkingTokens } : {}) };
}

export function createLlamaProvider(deps: LlamaDeps): LLMProvider {
  const find = (id: string) => deps.models.find((m) => m.id === id);

  // GET /props once per model start. The cache key is the run key, which changes on every start.
  // A failed read is not an error for the chat: the field is then sent, as before.
  const templateCache = new Map<string, Promise<boolean>>();
  const rejectsNone = (ep: LlamaEndpoint): Promise<boolean> => {
    let v = templateCache.get(ep.apiKey);
    if (!v) {
      v = readRejectsNone(deps.fetch, ep);
      templateCache.set(ep.apiKey, v);
    }
    return v;
  };
  const secrets = (): string[] => {
    const e = deps.endpoint();
    return e ? [e.apiKey] : [];
  };

  async function getCapabilities(model: string): Promise<LLMCapabilities> {
    const m = find(model);
    if (!m) throw new LLMError('not_found', `no local model "${model}" is configured`, { provider: 'llamacpp', retryable: false });
    return capabilitiesFor(m, m.contextSize ?? deps.contextSize);
  }

  async function getModels(): Promise<LLMModel[]> {
    return deps.models.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      capabilitySource: 'config' as const,
      capabilities: capabilitiesFor(m, m.contextSize ?? deps.contextSize),
    }));
  }

  async function* stream(req: LLMRequest): AsyncGenerator<LLMStreamEvent> {
    let caps: LLMCapabilities;
    try {
      caps = await getCapabilities(req.model);
    } catch (e) {
      yield { type: 'error', error: e as LLMError };
      return;
    }
    const problems = checkCapabilities(caps, req, 'llamacpp');
    if (problems.length > 0) {
      yield { type: 'error', error: problems[0] as LLMError };
      return;
    }
    const ep = deps.endpoint();
    if (!ep) {
      yield { type: 'error', error: new LLMError('overloaded', 'the local model is not running. Start it from the model menu.', { provider: 'llamacpp', retryable: true }) };
      return;
    }
    const omit = await rejectsNone(ep);
    let res: Response;
    try {
      res = await deps.fetch(`${ep.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: `Bearer ${ep.apiKey}` },
        body: jsonBody(toChatBody(withThinking(req, find(req.model)), { rejectsReasoningEffortNone: omit })),
        ...(req.signal ? { signal: req.signal } : {}),
      });
    } catch {
      yield {
        type: 'error',
        error: req.signal?.aborted
          ? new LLMError('cancelled', 'the request was cancelled', { provider: 'llamacpp', retryable: false })
          : new LLMError('connection', 'could not reach the local model server', { provider: 'llamacpp', retryable: true }),
      };
      return;
    }
    if (!res.ok) {
      yield { type: 'error', error: httpError('llamacpp', res.status, await readErrorBody(res, secrets()), LLAMA_ERROR_TYPES) };
      return;
    }
    yield* driveStream(res, createChatReducer(), { provider: 'llamacpp', secrets, ...(req.signal ? { signal: req.signal } : {}) });
  }

  return {
    id: 'llamacpp',
    getCapabilities,
    getModels,
    async generate(req) {
      return collect(req.model, stream(req));
    },
    stream,
  };
}
