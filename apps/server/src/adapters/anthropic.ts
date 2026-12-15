// Anthropic Messages API adapter (POST /v1/messages with stream: true, GET /v1/models).
// Wire shapes checked against platform.claude.com docs: streaming, models list, errors (current as of 2026-12).
// Request header: x-api-key and anthropic-version. The version value comes from ai.config.json.

import {
  checkCapabilities,
  collect,
  LLMError,
  type JsonValue,
  type ParsedArgs,
  type ContentPart,
  type FinishReason,
  type LLMCapabilities,
  type LLMModel,
  type LLMProvider,
  type LLMRequest,
  type LLMStreamEvent,
  type Message,
  type ToolResultPart,
} from '@cad/ai';
import type { SseMessage } from '../sse.js';
import { missingKeyMessage, type KeyStore } from '../keys.js';
import { driveStream, httpError, jsonBody, readErrorBody, type StreamReducer } from './common.js';

type Wire = Record<string, unknown>;

// ---- Outbound -------------------------------------------------------------------------------------

function imageBlock(p: { kind: 'base64'; mediaType: string; data: string }): Wire {
  return { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } };
}

function toolResultContent(parts: ToolResultPart[]): Wire[] {
  return parts.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : imageBlock(p.source)));
}

function partToWire(p: ContentPart): Wire | undefined {
  switch (p.type) {
    case 'text':
      return { type: 'text', text: p.text };
    case 'image':
      return imageBlock(p.source);
    case 'tool_call':
      return { type: 'tool_use', id: p.callId, name: p.name, input: p.input };
    case 'tool_result':
      return {
        type: 'tool_result',
        tool_use_id: p.callId,
        is_error: p.isError ?? false,
        content: toolResultContent(p.content),
      };
    case 'reasoning':
      // A thinking block is only valid with its signature, unchanged. Without one it is dropped.
      return p.signature !== undefined ? { type: 'thinking', thinking: p.text, signature: p.signature } : undefined;
  }
}

// Anthropic has no tool role: tool results are user-role blocks. Same-role neighbours are merged.
function messagesToWire(messages: Message[]): Array<{ role: 'user' | 'assistant'; content: Wire[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: Wire[] }> = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks = m.content.map(partToWire).filter((b): b is Wire => b !== undefined);
    if (blocks.length === 0) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  }
  return out;
}

// From 2026-10-21 the Messages API rejects temperature, top_p and top_k with a 400, even at their defaults.
// Versions are YYYY-MM-DD strings, so a string comparison orders them. Source: the 2026-10-21 migration guide,
// https://platform.claude.com/docs/en/api/migration-2026-10-21
export const SAMPLING_REMOVED_FROM = '2026-10-21';

export function samplingIgnored(anthropicVersion: string): boolean {
  return anthropicVersion >= SAMPLING_REMOVED_FROM;
}

// Fields the request asked for that this version will not send. The caller is told about each one.
export function ignoredFields(req: LLMRequest, anthropicVersion: string): string[] {
  return req.temperature !== undefined && samplingIgnored(anthropicVersion) ? ['temperature'] : [];
}

export function toAnthropicBody(req: LLMRequest, anthropicVersion = SAMPLING_REMOVED_FROM): Wire {
  const body: Wire = {
    model: req.model,
    max_tokens: req.maxOutputTokens ?? 4096,
    messages: messagesToWire(req.messages),
    stream: true,
  };
  if (req.system) body.system = req.system;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
      ...(t.strict !== undefined ? { strict: t.strict } : {}),
      eager_input_streaming: true,
    }));
  }
  if (req.toolChoice) {
    const tc = req.toolChoice;
    const wire: Wire =
      tc.type === 'required' ? { type: 'any' } : tc.type === 'tool' ? { type: 'tool', name: tc.name } : { type: tc.type };
    if (req.parallelToolCalls === false) wire.disable_parallel_tool_use = true;
    body.tool_choice = wire;
  } else if (req.parallelToolCalls === false) {
    body.tool_choice = { type: 'auto', disable_parallel_tool_use: true };
  }
  if (req.output?.kind === 'json_schema') {
    body.output_config = { format: { type: 'json_schema', schema: req.output.schema } };
  }
  if (req.temperature !== undefined && !samplingIgnored(anthropicVersion)) body.temperature = req.temperature;
  if (req.thinking === 'off') body.thinking = { type: 'disabled' };
  return body;
}

// ---- Inbound --------------------------------------------------------------------------------------

const STOP: Record<string, FinishReason> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  tool_use: 'tool_calls',
  max_tokens: 'length',
  pause_turn: 'paused',
  refusal: 'refusal',
  model_context_window_exceeded: 'length',
};

export const ANTHROPIC_ERROR_TYPES: Record<string, { code: LLMError['code']; retryable: boolean }> = {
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

class AnthropicReducer implements StreamReducer {
  finished = false;
  private blocks = new Map<number, { kind: 'text' } | { kind: 'reasoning' } | { kind: 'tool'; callId: string; raw: string } | { kind: 'other' }>();
  private stop: FinishReason | undefined;
  private rawStop: string | undefined;
  private usage: { inputTokens?: number; outputTokens?: number } = {};
  private sawText = false;
  private sawReasoning = false;
  private sawTool = false;

  handle(msg: SseMessage): LLMStreamEvent[] {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(msg.data) as Record<string, unknown>;
    } catch {
      return this.fail('server', 'the provider sent an event that is not JSON');
    }
    const out: LLMStreamEvent[] = [];
    switch (ev.type) {
      case 'message_start': {
        const m = ev.message as { model?: string; id?: string; usage?: { input_tokens?: number } } | undefined;
        out.push({ type: 'start', model: m?.model ?? 'unknown', ...(m?.id ? { requestId: m.id } : {}) });
        if (typeof m?.usage?.input_tokens === 'number') this.usage.inputTokens = m.usage.input_tokens;
        return out;
      }
      case 'content_block_start': {
        const index = Number(ev.index);
        const cb = ev.content_block as { type?: string; id?: string; name?: string } | undefined;
        if (cb?.type === 'tool_use' && cb.id && cb.name) {
          this.sawTool = true;
          this.blocks.set(index, { kind: 'tool', callId: cb.id, raw: '' });
          out.push({ type: 'tool_call_start', index, callId: cb.id, name: cb.name });
        } else if (cb?.type === 'text') this.blocks.set(index, { kind: 'text' });
        else if (cb?.type === 'thinking') this.blocks.set(index, { kind: 'reasoning' });
        else this.blocks.set(index, { kind: 'other' });
        return out;
      }
      case 'content_block_delta': {
        const index = Number(ev.index);
        const d = ev.delta as Record<string, unknown> | undefined;
        const b = this.blocks.get(index);
        if (d?.type === 'text_delta' && typeof d.text === 'string') {
          this.sawText = true;
          out.push({ type: 'text_delta', index, text: d.text });
        } else if (d?.type === 'thinking_delta' && typeof d.thinking === 'string') {
          this.sawReasoning = true;
          out.push({ type: 'reasoning_delta', index, text: d.thinking });
        } else if (d?.type === 'signature_delta' && typeof d.signature === 'string' && b?.kind === 'reasoning') {
          // The signature must come back unchanged with the thinking text, or the API rejects the next request.
          out.push({ type: 'reasoning_signature', index, signature: d.signature, provider: 'anthropic' });
        }
        else if (d?.type === 'input_json_delta' && typeof d.partial_json === 'string' && b?.kind === 'tool') {
          b.raw += d.partial_json;
          out.push({ type: 'tool_call_args_delta', index, callId: b.callId, partialJson: d.partial_json });
        }
        return out;
      }
      case 'content_block_stop': {
        const index = Number(ev.index);
        const b = this.blocks.get(index);
        if (b?.kind === 'tool') {
          out.push({ type: 'tool_call_end', index, callId: b.callId, args: parseArgs(b.raw) });
        }
        return out;
      }
      case 'message_delta': {
        const d = ev.delta as { stop_reason?: string | null } | undefined;
        if (d?.stop_reason) {
          this.stop = STOP[d.stop_reason] ?? 'stop';
          this.rawStop = d.stop_reason;
        }
        const u = ev.usage as { output_tokens?: number } | undefined;
        if (typeof u?.output_tokens === 'number') this.usage.outputTokens = u.output_tokens;
        out.push({ type: 'usage', ...this.usage });
        return out;
      }
      case 'message_stop':
        this.finished = true;
        // The token limit ran out inside thinking: no answer and no tool call. Report it, not an empty reply.
        if (this.stop === 'length' && this.sawReasoning && !this.sawText && !this.sawTool) {
          return [
            {
              type: 'error',
              error: new LLMError('output_budget_exhausted', 'the model used its whole output budget on thinking and wrote no answer. Raise the output limit or turn thinking off.', {
                provider: 'anthropic',
                retryable: false,
              }),
            },
          ];
        }
        out.push({ type: 'finish', reason: this.stop ?? 'stop', ...(this.rawStop ? { rawReason: this.rawStop } : {}) });
        return out;
      case 'ping':
        return out;
      case 'error': {
        const e = ev.error as { type?: string; message?: string } | undefined;
        const t = e?.type ?? 'unknown';
        const m = ANTHROPIC_ERROR_TYPES[t] ?? { code: 'unknown' as const, retryable: false };
        this.finished = true;
        return [{ type: 'error', error: new LLMError(m.code, e?.message ?? 'provider error', { provider: 'anthropic', providerType: t, retryable: m.retryable }) }];
      }
      default:
        return out; // unknown future event types are ignored
    }
  }

  end(): LLMStreamEvent[] {
    if (this.finished) return [];
    this.finished = true;
    return [{ type: 'error', error: new LLMError('connection', 'the stream ended before the model finished', { provider: 'anthropic', retryable: true }) }];
  }

  private fail(code: LLMError['code'], message: string): LLMStreamEvent[] {
    this.finished = true;
    return [{ type: 'error', error: new LLMError(code, message, { provider: 'anthropic', retryable: code === 'server' }) }];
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

export function createAnthropicReducer(): StreamReducer {
  return new AnthropicReducer();
}

// ---- Capabilities from GET /v1/models -------------------------------------------------------------

interface AnthropicModelInfo {
  id: string;
  display_name?: string;
  max_input_tokens?: number | null;
  capabilities?: {
    image_input?: { supported?: boolean };
    structured_outputs?: { supported?: boolean };
    thinking?: { supported?: boolean };
  } | null;
}

export function capabilitiesFromAnthropic(m: AnthropicModelInfo): LLMCapabilities {
  const c = m.capabilities ?? {};
  const caps: LLMCapabilities = {
    streaming: true,
    tools: true,
    parallelToolCalls: true,
    toolArgStreaming: true,
    toolChoice: { auto: true, required: true, named: true, none: true },
    structuredOutput: c.structured_outputs?.supported === true ? 'provider-strict' : 'none',
    // The models list does not say whether structured output and tools can share one request. Assume not.
    structuredOutputWithTools: false,
    imageInput: c.image_input?.supported === true,
    reasoningBlocks: c.thinking?.supported === true,
  };
  if (typeof m.max_input_tokens === 'number' && m.max_input_tokens > 0) caps.contextWindowTokens = m.max_input_tokens;
  return caps;
}

// Used when the models list cannot be read. It keeps tools and text, and refuses images and schemas.
export const CONSERVATIVE_ANTHROPIC: LLMCapabilities = {
  streaming: true,
  tools: true,
  parallelToolCalls: true,
  toolArgStreaming: true,
  toolChoice: { auto: true, required: true, named: true, none: true },
  structuredOutput: 'none',
  structuredOutputWithTools: false,
  imageInput: false,
  reasoningBlocks: false,
};

// ---- Provider -------------------------------------------------------------------------------------

export interface AnthropicDeps {
  fetch: typeof fetch;
  keys: KeyStore;
  baseUrl: string;
  anthropicVersion: string;
  now?: () => number;
}

const MODELS_TTL_MS = 5 * 60_000;

export function createAnthropicProvider(deps: AnthropicDeps): LLMProvider {
  const now = deps.now ?? Date.now;
  let cache: { at: number; models: LLMModel[] } | undefined;
  const secrets = () => deps.keys.knownSecrets();

  // An auth failure may mean the key was rotated or removed. Forget the cached presence so the next use re-checks.
  const authAware = (err: LLMError): LLMError => {
    if (err.code === 'auth') deps.keys.invalidate('anthropic');
    return err;
  };

  const headers = (key: string) => ({
    'content-type': 'application/json',
    'x-api-key': key,
    'anthropic-version': deps.anthropicVersion,
  });

  async function getModels(): Promise<LLMModel[]> {
    if (cache && now() - cache.at < MODELS_TTL_MS) return cache.models;
    const key = await deps.keys.lookup('anthropic');
    if (!key) throw new LLMError('auth', missingKeyMessage(deps.keys, 'anthropic', 'Anthropic'), { provider: 'anthropic', retryable: false });
    const res = await deps.fetch(`${deps.baseUrl}/v1/models?limit=100`, { method: 'GET', headers: headers(key.key) });
    if (!res.ok) {
      throw authAware(httpError('anthropic', res.status, await readErrorBody(res, secrets()), ANTHROPIC_ERROR_TYPES));
    }
    const body = (await res.json()) as { data?: AnthropicModelInfo[] };
    const models: LLMModel[] = (body.data ?? []).map((m) => {
      const entry: LLMModel = { id: m.id, capabilitySource: 'provider-reported', capabilities: capabilitiesFromAnthropic(m) };
      if (m.display_name) entry.displayName = m.display_name;
      return entry;
    });
    cache = { at: now(), models };
    return models;
  }

  async function getCapabilities(model: string): Promise<LLMCapabilities> {
    try {
      const found = (await getModels()).find((m) => m.id === model);
      return found ? found.capabilities : CONSERVATIVE_ANTHROPIC;
    } catch {
      return CONSERVATIVE_ANTHROPIC;
    }
  }

  async function* stream(req: LLMRequest): AsyncGenerator<LLMStreamEvent> {
    const caps = await getCapabilities(req.model);
    const problems = checkCapabilities(caps, req, 'anthropic');
    if (problems.length > 0) {
      yield { type: 'error', error: problems[0] as LLMError };
      return;
    }
    for (const field of ignoredFields(req, deps.anthropicVersion)) {
      yield { type: 'notice', code: 'ignored_field', message: `anthropic ignored "${field}": API version ${deps.anthropicVersion} does not accept it` };
    }
    const key = await deps.keys.lookup('anthropic');
    if (!key) {
      yield { type: 'error', error: new LLMError('auth', missingKeyMessage(deps.keys, 'anthropic', 'Anthropic', ': set ANTHROPIC_API_KEY or add a Keychain item'), { provider: 'anthropic', retryable: false }) };
      return;
    }
    const ctx = { provider: 'anthropic' as const, secrets, ...(req.signal ? { signal: req.signal } : {}) };
    let res: Response;
    try {
      res = await deps.fetch(`${deps.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: { ...headers(key.key), accept: 'text/event-stream' },
        body: jsonBody(toAnthropicBody(req, deps.anthropicVersion)),
        ...(req.signal ? { signal: req.signal } : {}),
      });
    } catch (e) {
      yield { type: 'error', error: req.signal?.aborted ? new LLMError('cancelled', 'the request was cancelled', { provider: 'anthropic', retryable: false }) : new LLMError('connection', `could not reach Anthropic: ${(e as Error).name}`, { provider: 'anthropic', retryable: true }) };
      return;
    }
    if (!res.ok) {
      yield { type: 'error', error: authAware(httpError('anthropic', res.status, await readErrorBody(res, secrets()), ANTHROPIC_ERROR_TYPES)) };
      return;
    }
    yield* driveStream(res, createAnthropicReducer(), ctx);
  }

  return {
    id: 'anthropic',
    getCapabilities,
    async getModels() {
      return getModels();
    },
    async generate(req) {
      return collect(req.model, stream(req));
    },
    stream,
  };
}

