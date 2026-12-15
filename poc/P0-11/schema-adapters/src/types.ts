// Internal provider-neutral schema for the AI assistant (P0-11 proposal).
// Provider-specific shapes never leave src/adapters/*. The CAD domain depends only on these types.

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonSchema = { [key: string]: unknown };

export type ProviderId = 'anthropic' | 'openai' | 'llamacpp' | (string & {});

// ---- Messages and content parts -------------------------------------------------------------

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export type ImageSource =
  | { kind: 'base64'; mediaType: ImageMediaType; data: string }
  | { kind: 'url'; url: string };

// Parts that may appear inside a tool result.
export type ToolResultPart = { type: 'text'; text: string } | { type: 'image'; source: ImageSource };

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; source: ImageSource }
  // Assistant-produced call. `input` is always a parsed object, never a raw string.
  | { type: 'tool_call'; callId: string; name: string; input: JsonValue }
  // Result of a call. Lives in a message with role 'tool'. Adapters decide the wire position.
  | { type: 'tool_result'; callId: string; isError?: boolean; content: ToolResultPart[] }
  // Reasoning or thinking text. `signature` must round-trip unchanged for Anthropic.
  | { type: 'reasoning'; text: string; provider?: ProviderId; signature?: string };

export type Message =
  | { role: 'user'; content: ContentPart[] }
  | { role: 'assistant'; content: ContentPart[] }
  | { role: 'tool'; content: ContentPart[] };

// ---- Tools ----------------------------------------------------------------------------------

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: JsonSchema; // JSON Schema object; every CAD tool gets one (spec 9.1)
  strict?: boolean;
}

export type ToolChoice =
  | { type: 'auto' }
  | { type: 'none' }
  | { type: 'required' }
  | { type: 'tool'; name: string };

// ---- Requests -------------------------------------------------------------------------------

export type OutputSpec =
  | { kind: 'text' }
  | { kind: 'json_schema'; name: string; schema: JsonSchema };

export interface LLMRequest {
  model: string;
  system?: string;
  messages: Message[];
  tools?: ToolDef[];
  toolChoice?: ToolChoice;
  // undefined = provider default. false = ask for at most one call per turn.
  parallelToolCalls?: boolean;
  output?: OutputSpec;
  maxOutputTokens?: number;
  temperature?: number;
  // Turn thinking on or off where the provider supports it.
  thinking?: 'off' | 'on';
  signal?: AbortSignal;
  timeoutMs?: number;
}

// ---- Stream events --------------------------------------------------------------------------

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'refusal' | 'paused' | 'cancelled' | 'error';

export type ParsedArgs = { ok: true; input: JsonValue } | { ok: false; raw: string; reason: string };

export type LLMStreamEvent =
  | { type: 'start'; model: string; requestId?: string }
  | { type: 'text_delta'; index: number; text: string }
  | { type: 'reasoning_delta'; index: number; text: string }
  | { type: 'tool_call_start'; index: number; callId: string; name: string }
  // partialJson is a raw fragment. It is not guaranteed to be valid JSON on its own.
  | { type: 'tool_call_args_delta'; index: number; callId: string; partialJson: string }
  | { type: 'tool_call_end'; index: number; callId: string; args: ParsedArgs }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number }
  | { type: 'finish'; reason: FinishReason; rawReason?: string }
  | { type: 'error'; error: LLMError };

// ---- Errors ---------------------------------------------------------------------------------

export type LLMErrorCode =
  | 'auth'
  | 'permission'
  | 'not_found'
  | 'invalid_request'
  | 'rate_limited'
  | 'overloaded'
  | 'context_too_long'
  | 'unsupported_capability'
  | 'timeout'
  | 'cancelled'
  | 'connection'
  | 'server'
  | 'unknown';

export interface LLMErrorDetail {
  provider: ProviderId;
  status?: number;
  providerType?: string; // e.g. Anthropic "overloaded_error", llama.cpp "exceed_context_size_error"
  requestId?: string;
  retryable: boolean;
}

export class LLMError extends Error {
  readonly code: LLMErrorCode;
  readonly detail: LLMErrorDetail;

  constructor(code: LLMErrorCode, message: string, detail: LLMErrorDetail) {
    super(message);
    this.name = 'LLMError';
    this.code = code;
    this.detail = detail;
  }
}

// ---- Capabilities and models ----------------------------------------------------------------

export interface LLMCapabilities {
  streaming: boolean;
  tools: boolean;
  parallelToolCalls: boolean; // provider can emit >1 call in a turn
  toolArgStreaming: boolean; // provider streams partial argument JSON
  toolChoice: { auto: boolean; required: boolean; named: boolean; none: boolean };
  // How structured output is enforced. 'grammar' = llama.cpp-side constrained sampling.
  structuredOutput: 'none' | 'provider-strict' | 'grammar';
  // Can a structured-output constraint and tools be active in the same request?
  structuredOutputWithTools: boolean;
  imageInput: boolean;
  reasoningBlocks: boolean;
  contextWindowTokens?: number;
}

export interface LLMModel {
  id: string;
  displayName?: string;
  // 'provider-reported' = from a models API. 'probed' = from a live server probe. 'config' = user-declared.
  capabilitySource: 'provider-reported' | 'probed' | 'config';
  capabilities: LLMCapabilities;
}

// ---- Provider contract ----------------------------------------------------------------------

export interface LLMResponse {
  model: string;
  message: Message;
  finish: FinishReason;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface LLMProvider {
  readonly id: ProviderId;
  // Async, because llama.cpp must probe the running server. Spec 5.5 sketches a sync method.
  getCapabilities(model: string): Promise<LLMCapabilities>;
  getModels(): Promise<LLMModel[]>;
  generate(req: LLMRequest): Promise<LLMResponse>;
  stream(req: LLMRequest): AsyncIterable<LLMStreamEvent>;
}
