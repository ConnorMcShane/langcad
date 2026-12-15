// Provider-neutral AI types (ADR-003). Provider wire shapes never leave apps/server/src/adapters.
// This package is headless: no DOM, no React, no Node built-ins. It runs in the browser and in Node.

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

// A JSON Schema object. Validation supports the subset documented in schema.ts.
export type JsonSchema = { [key: string]: unknown };

export type ProviderId = 'anthropic' | 'openai' | 'llamacpp' | 'fake';

// ---- Content and messages ---------------------------------------------------------------------

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export type ImageSource = { kind: 'base64'; mediaType: ImageMediaType; data: string };

export type ToolResultPart = { type: 'text'; text: string } | { type: 'image'; source: ImageSource };

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; source: ImageSource }
  // Produced by the assistant. `input` is always parsed. Malformed arguments never reach this type.
  | { type: 'tool_call'; callId: string; name: string; input: JsonValue }
  // Result of a call. Lives in a message with role 'tool'. Adapters decide the wire position.
  | { type: 'tool_result'; callId: string; isError?: boolean; content: ToolResultPart[] }
  // Thinking text. `signature` must round-trip unchanged (Anthropic).
  | { type: 'reasoning'; text: string; provider?: ProviderId; signature?: string };

export type Message =
  | { role: 'user'; content: ContentPart[] }
  | { role: 'assistant'; content: ContentPart[] }
  | { role: 'tool'; content: ContentPart[] };

// ---- Tools --------------------------------------------------------------------------------------

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  // Provider strict mode, where supported. Adapters ignore it when the provider has no such flag.
  strict?: boolean;
}

export type ToolChoice = { type: 'auto' } | { type: 'none' } | { type: 'required' } | { type: 'tool'; name: string };

// ---- Requests -----------------------------------------------------------------------------------

export type OutputSpec = { kind: 'text' } | { kind: 'json_schema'; name: string; schema: JsonSchema };

export interface LLMRequest {
  model: string;
  system?: string;
  messages: Message[];
  tools?: ToolDef[];
  toolChoice?: ToolChoice;
  // undefined = provider default. false = at most one tool call per turn.
  parallelToolCalls?: boolean;
  output?: OutputSpec;
  maxOutputTokens?: number;
  temperature?: number;
  // Turn thinking off where the provider supports it. 'on' is a hint; adapters may ignore it.
  thinking?: 'off' | 'on';
  signal?: AbortSignal;
}

// ---- Stream events ------------------------------------------------------------------------------

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'refusal' | 'paused' | 'cancelled' | 'error';

// Arguments of one tool call once its stream block has closed.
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
  // A reasoning block closed with its signature (Anthropic) or its opaque item (OpenAI). Must round-trip unchanged.
  | { type: 'reasoning_signature'; index: number; signature: string; provider?: ProviderId }
  // A non-fatal notice to the caller, e.g. a request field the provider ignores.
  | { type: 'notice'; code: string; message: string }
  | { type: 'error'; error: LLMError };

// ---- Errors -------------------------------------------------------------------------------------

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
  | 'unknown'
  | 'tool_unsettled' // a tool call neither finished nor failed in time; its effect is unknown
  | 'output_budget_exhausted'; // the turn ended by length with only reasoning and no answer

// A tool call that did not settle in time. Its effect on the model is unknown until `settled` resolves.
// Contract for the caller (the modelling controller, a later mission): hold the model edit lock until every
// pending call's `settled` has resolved before applying another edit. runAgent never starts another call
// while one is pending, and it never reports such a call to the model as finished or failed.
export interface PendingToolCall {
  callId: string;
  name: string;
  settled: Promise<void>;
}

export interface LLMErrorDetail {
  provider: ProviderId | 'agent';
  status?: number;
  providerType?: string;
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

// ---- Capabilities and models --------------------------------------------------------------------

export interface LLMCapabilities {
  streaming: boolean;
  tools: boolean;
  parallelToolCalls: boolean;
  toolArgStreaming: boolean;
  toolChoice: { auto: boolean; required: boolean; named: boolean; none: boolean };
  structuredOutput: 'none' | 'provider-strict' | 'grammar';
  // Can a structured-output constraint and tools be active in one request?
  structuredOutputWithTools: boolean;
  imageInput: boolean;
  reasoningBlocks: boolean;
  contextWindowTokens?: number;
}

export interface LLMModel {
  id: string;
  displayName?: string;
  // 'provider-reported' from a models API, 'probed' from a live server, 'config' from the local config file.
  capabilitySource: 'provider-reported' | 'probed' | 'config';
  capabilities: LLMCapabilities;
}

// ---- Provider contract --------------------------------------------------------------------------

export interface LLMResponse {
  model: string;
  message: Message;
  finish: FinishReason;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface LLMProvider {
  readonly id: ProviderId;
  // Async: a provider may need to probe the server or call a models API.
  getCapabilities(model: string): Promise<LLMCapabilities>;
  getModels(): Promise<LLMModel[]>;
  // Built on stream() through collect(), so the two paths cannot disagree.
  generate(req: LLMRequest): Promise<LLMResponse>;
  stream(req: LLMRequest): AsyncIterable<LLMStreamEvent>;
}
