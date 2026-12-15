// OpenAI Responses API adapter (POST /v1/responses with stream: true).
// Event names and fields checked against developers.openai.com (streaming, function calling, error codes), 2026-12.
// Fields the public guides do not show are handled defensively and listed as unverified in the report.

import {
  checkCapabilities,
  collect,
  LLMError,
  type ContentPart,
  type JsonValue,
  type LLMCapabilities,
  type LLMModel,
  type LLMProvider,
  type LLMRequest,
  type LLMStreamEvent,
  type Message,
  type ParsedArgs,
} from '@cad/ai';
import type { SseMessage } from '../sse.js';
import type { KeyStore } from '../keys.js';
import { driveStream, httpError, jsonBody, readErrorBody, type StreamReducer } from './common.js';

type Wire = Record<string, unknown>;

// ---- Outbound -------------------------------------------------------------------------------------

const dataUrl = (s: { mediaType: string; data: string }) => `data:${s.mediaType};base64,${s.data}`;

export function toResponsesBody(req: LLMRequest): Wire {
  const input: Wire[] = [];
  for (const m of req.messages as Message[]) {
    if (m.role === 'tool') {
      const late: Wire[] = [];
      for (const p of m.content) {
        if (p.type !== 'tool_result') continue;
        const text = p.content
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
          .map((c) => c.text)
          .join('\n');
        input.push({ type: 'function_call_output', call_id: p.callId, output: p.isError ? `Error: ${text}` : text });
        // Images in a tool result go in a follow-up user message, because the output field is text.
        for (const c of p.content) if (c.type === 'image') late.push({ type: 'input_image', image_url: dataUrl(c.source) });
      }
      if (late.length) input.push({ role: 'user', content: late });
    } else if (m.role === 'assistant') {
      const texts = m.content.filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text');
      if (texts.length) input.push({ role: 'assistant', content: texts.map((t) => ({ type: 'output_text', text: t.text })) });
      for (const p of m.content) {
        if (p.type === 'tool_call') input.push({ type: 'function_call', call_id: p.callId, name: p.name, arguments: JSON.stringify(p.input) });
      }
    } else {
      const parts: Wire[] = [];
      for (const p of m.content) {
        if (p.type === 'text') parts.push({ type: 'input_text', text: p.text });
        else if (p.type === 'image') parts.push({ type: 'input_image', image_url: dataUrl(p.source) });
      }
      if (parts.length) input.push({ role: 'user', content: parts });
    }
  }
  const body: Wire = { model: req.model, input, stream: true, store: false };
  if (req.system) body.instructions = req.system;
  if (req.maxOutputTokens !== undefined) body.max_output_tokens = req.maxOutputTokens;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({
      type: 'function',
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
      strict: t.strict ?? false,
    }));
  }
  if (req.toolChoice) {
    const tc = req.toolChoice;
    body.tool_choice = tc.type === 'tool' ? { type: 'function', name: tc.name } : tc.type;
  }
  if (req.parallelToolCalls !== undefined) body.parallel_tool_calls = req.parallelToolCalls;
  if (req.output?.kind === 'json_schema') {
    body.text = { format: { type: 'json_schema', name: req.output.name, schema: req.output.schema, strict: true } };
  }
  // req.thinking is not mapped: reasoning models cannot be switched off through this endpoint.
  return body;
}

// ---- Inbound --------------------------------------------------------------------------------------

export const OPENAI_ERROR_TYPES: Record<string, { code: LLMError['code']; retryable: boolean }> = {
  invalid_request_error: { code: 'invalid_request', retryable: false },
  authentication_error: { code: 'auth', retryable: false },
  permission_error: { code: 'permission', retryable: false },
  not_found_error: { code: 'not_found', retryable: false },
  model_not_found: { code: 'not_found', retryable: false },
  rate_limit_exceeded: { code: 'rate_limited', retryable: true },
  slow_down: { code: 'rate_limited', retryable: true },
  insufficient_quota: { code: 'permission', retryable: false },
  server_is_overloaded: { code: 'overloaded', retryable: true },
  service_unavailable_error: { code: 'overloaded', retryable: true },
  server_error: { code: 'server', retryable: true },
};

interface OpenCall {
  callId: string;
  raw: string;
}

class ResponsesReducer implements StreamReducer {
  finished = false;
  private calls = new Map<number, OpenCall>();
  private sawCall = false;
  private usage: { inputTokens?: number; outputTokens?: number } | undefined;

  handle(msg: SseMessage): LLMStreamEvent[] {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(msg.data) as Record<string, unknown>;
    } catch {
      return this.fail('server', 'the provider sent an event that is not JSON');
    }
    const out: LLMStreamEvent[] = [];
    switch (ev.type) {
      case 'response.created': {
        const r = ev.response as { model?: string; id?: string } | undefined;
        out.push({ type: 'start', model: r?.model ?? 'unknown', ...(r?.id ? { requestId: r.id } : {}) });
        return out;
      }
      case 'response.output_item.added': {
        const item = ev.item as { type?: string; call_id?: string; name?: string } | undefined;
        if (item?.type === 'function_call' && typeof item.call_id === 'string' && typeof item.name === 'string') {
          const index = Number(ev.output_index);
          this.calls.set(index, { callId: item.call_id, raw: '' });
          this.sawCall = true;
          out.push({ type: 'tool_call_start', index, callId: item.call_id, name: item.name });
        }
        return out;
      }
      case 'response.output_text.delta':
        if (typeof ev.delta === 'string') out.push({ type: 'text_delta', index: Number(ev.output_index ?? 0), text: ev.delta });
        return out;
      case 'response.function_call_arguments.delta': {
        const index = Number(ev.output_index);
        const c = this.calls.get(index);
        if (c && typeof ev.delta === 'string') {
          c.raw += ev.delta;
          out.push({ type: 'tool_call_args_delta', index, callId: c.callId, partialJson: ev.delta });
        }
        return out;
      }
      case 'response.function_call_arguments.done': {
        const index = Number(ev.output_index);
        const c = this.calls.get(index);
        if (c) {
          if (c.raw === '' && typeof ev.arguments === 'string') c.raw = ev.arguments;
          out.push({ type: 'tool_call_end', index, callId: c.callId, args: parseArgs(c.raw) });
          this.calls.delete(index);
        }
        return out;
      }
      case 'response.completed': {
        this.closeOpenCalls(out);
        this.readUsage(ev.response);
        if (this.usage) out.push({ type: 'usage', ...this.usage });
        out.push({ type: 'finish', reason: this.sawCall ? 'tool_calls' : 'stop' });
        this.finished = true;
        return out;
      }
      case 'response.incomplete': {
        this.closeOpenCalls(out);
        const reason = (ev.response as { incomplete_details?: { reason?: string } } | undefined)?.incomplete_details?.reason ?? 'unknown';
        out.push({ type: 'finish', reason: reason === 'max_output_tokens' ? 'length' : 'stop', rawReason: reason });
        this.finished = true;
        return out;
      }
      case 'response.failed': {
        const err = (ev.response as { error?: { message?: string; code?: string } } | undefined)?.error;
        return this.fail('server', err?.message ?? 'the response failed', err?.code);
      }
      case 'error': {
        const message = typeof ev.message === 'string' ? ev.message : 'provider error';
        const code = typeof ev.code === 'string' ? ev.code : undefined;
        return this.fail('server', message, code);
      }
      default:
        return out; // in_progress, output_item.done, content_part, reasoning and refusal events
    }
  }

  end(): LLMStreamEvent[] {
    if (this.finished) return [];
    this.finished = true;
    return [{ type: 'error', error: new LLMError('connection', 'the stream ended before the response completed', { provider: 'openai', retryable: true }) }];
  }

  private closeOpenCalls(out: LLMStreamEvent[]): void {
    for (const [index, c] of this.calls) {
      out.push({ type: 'tool_call_end', index, callId: c.callId, args: parseArgs(c.raw) });
    }
    this.calls.clear();
  }

  private readUsage(r: unknown): void {
    const u = (r as { usage?: { input_tokens?: number; output_tokens?: number } } | undefined)?.usage;
    if (u) this.usage = { inputTokens: u.input_tokens, outputTokens: u.output_tokens };
  }

  private fail(code: LLMError['code'], message: string, providerType?: string): LLMStreamEvent[] {
    this.finished = true;
    const detail: { provider: 'openai'; retryable: boolean; providerType?: string } = { provider: 'openai', retryable: code === 'server' };
    if (providerType) detail.providerType = providerType;
    return [{ type: 'error', error: new LLMError(code, message, detail) }];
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

export function createResponsesReducer(): StreamReducer {
  return new ResponsesReducer();
}

// ---- Capabilities ---------------------------------------------------------------------------------

// GET /v1/models returns ids only. Capabilities come from this name-based profile and are marked as config.
export function openaiCapabilities(model: string): LLMCapabilities {
  const vision = /^gpt-(4o|4\.1|5)/.test(model);
  return {
    streaming: true,
    tools: true,
    parallelToolCalls: true,
    toolArgStreaming: true,
    toolChoice: { auto: true, required: true, named: true, none: true },
    structuredOutput: 'provider-strict',
    structuredOutputWithTools: false,
    imageInput: vision,
    reasoningBlocks: false,
  };
}

// ---- Provider -------------------------------------------------------------------------------------

export interface OpenAIDeps {
  fetch: typeof fetch;
  keys: KeyStore;
  baseUrl: string;
}

export function createOpenAIProvider(deps: OpenAIDeps): LLMProvider {
  const secrets = () => deps.keys.knownSecrets();

  async function getModels(): Promise<LLMModel[]> {
    const key = await deps.keys.lookup('openai');
    if (!key) throw new LLMError('auth', 'no OpenAI API key is configured', { provider: 'openai', retryable: false });
    const res = await deps.fetch(`${deps.baseUrl}/v1/models`, { method: 'GET', headers: { authorization: `Bearer ${key.key}` } });
    if (!res.ok) throw httpError('openai', res.status, await readErrorBody(res, secrets()), OPENAI_ERROR_TYPES);
    const body = (await res.json()) as { data?: Array<{ id: string }> };
    return (body.data ?? [])
      .filter((m) => /^(gpt-|o\d)/.test(m.id))
      .map((m) => ({ id: m.id, capabilitySource: 'config' as const, capabilities: openaiCapabilities(m.id) }));
  }

  async function getCapabilities(model: string): Promise<LLMCapabilities> {
    return openaiCapabilities(model);
  }

  async function* stream(req: LLMRequest): AsyncGenerator<LLMStreamEvent> {
    const problems = checkCapabilities(await getCapabilities(req.model), req, 'openai');
    if (problems.length > 0) {
      yield { type: "error", error: problems[0] as LLMError };
      return;
    }
    const key = await deps.keys.lookup('openai');
    if (!key) {
      yield { type: 'error', error: new LLMError('auth', 'no OpenAI API key: set OPENAI_API_KEY or add a Keychain item', { provider: 'openai', retryable: false }) };
      return;
    }
    let res: Response;
    try {
      res = await deps.fetch(`${deps.baseUrl}/v1/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: `Bearer ${key.key}` },
        body: jsonBody(toResponsesBody(req)),
        ...(req.signal ? { signal: req.signal } : {}),
      });
    } catch {
      yield {
        type: 'error',
        error: req.signal?.aborted
          ? new LLMError('cancelled', 'the request was cancelled', { provider: 'openai', retryable: false })
          : new LLMError('connection', 'could not reach OpenAI', { provider: 'openai', retryable: true }),
      };
      return;
    }
    if (!res.ok) {
      yield { type: 'error', error: httpError('openai', res.status, await readErrorBody(res, secrets()), OPENAI_ERROR_TYPES) };
      return;
    }
    yield* driveStream(res, createResponsesReducer(), { provider: 'openai', secrets, ...(req.signal ? { signal: req.signal } : {}) });
  }

  return {
    id: 'openai',
    getCapabilities,
    getModels,
    async generate(req) {
      return collect(req.model, stream(req));
    },
    stream,
  };
}
