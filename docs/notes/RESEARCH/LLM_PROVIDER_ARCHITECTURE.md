# LLM provider architecture (P0-11, spec 4.6 and 5.5)

Status: research complete, 2026-12-14. Mission P0-11. Companion file: `docs/notes/RESEARCH/LOCAL_AI_MODELS.md` (local models, llama.cpp flags, memory).
Proof of concept: `poc/P0-11/schema-adapters/` (internal types, three adapters, 16 fixture tests, all passing). Memory estimator: `poc/P0-11/memory-estimate/estimate.mjs`.

No paid API was called. No model weights were downloaded. llama.cpp is not installed on this machine (`which llama-server` returns nothing), so nothing in this document was measured against a running llama-server. Everything about llama-server is from source and docs, and is labelled as such.

## 1. Decisions and main risk

1. **Internal schema, three server-side adapters.** Define one provider-neutral schema (messages, content parts, tools, stream events, errors, capabilities) in `src/ai/types.ts`. Adapters for Anthropic Messages, OpenAI Responses and llama.cpp `/v1/chat/completions` translate to and from it. No wire shape leaves the adapter folder. The CAD domain imports only the internal types (CLAUDE.md engineering rule 50).
2. **The browser never holds a provider key or talks to a model server directly.** Use a small local Node backend on `127.0.0.1` that owns all adapters, reads keys from the macOS Keychain (or env for CI), and exposes one same-origin streaming endpoint to the app. This also keeps llama-server's `--api-key` out of browser code and avoids CORS. Section 8 compares the options.
3. **Capability discovery is per model and async.** `getCapabilities(model)` returns a promise, because llama.cpp must probe the running server. Anthropic reports a `capabilities` object per model. llama.cpp reports `architecture.input_modalities` and template data. OpenAI's models endpoint reports only `id`, `created`, `owned_by` and `shutdown_date`, so OpenAI capabilities must come from a static table in config. That table is tagged `config`, not `provider-reported`.
4. **Structured output and tools must not be combined on llama.cpp.** llama.cpp drops a schema grammar when a tool grammar is active, and it rejects a raw grammar when tools are present (section 4.3). The planner therefore emits its plan through a `submit_plan` tool with a JSON schema, and uses `response_format` only for tool-free calls such as image-to-JSON extraction. The capability gate rejects the combined case before any request is sent.
5. **Provider errors normalise to `LLMError` with a code, a retryable flag and the provider's own type string.** The UI can show "model lacks image input" or "model still loading" without parsing text.
6. **Cancellation is an `AbortSignal` from the app down to the upstream fetch.** Closing the stream is the only cancellation the docs describe for synchronous streamed calls on Anthropic and OpenAI. For llama.cpp, cancellation on client disconnect exists in source history but the current behaviour is unverified (section 4.3).

**Main risk:** llama.cpp's tool and grammar interaction is only verified in source, not at runtime. A small local model may produce malformed tool arguments, which the adapter handles (invalid JSON is kept, not dropped), but the planner's reliability on tools is unmeasured. A benchmark mission is required before the planner is committed to one model (see `LOCAL_AI_MODELS.md`, section 7).

Secondary risk: the llama.cpp release history is inconsistent across sources (section 4.3). Pin a build and record it.

## 2. Evidence labels

- **[V]** verified from a primary source (official docs, repo source, licence, or Hugging Face API listing) in this session.
- **[S]** secondary source only (a PR description read through a mirror, a search snippet, a model card's own claim).
- **[P]** a project's own claim that I could not check in this session.
- **[I]** my inference from the verified facts.
- **[U]** unknown. I looked and did not find it.

## 3. Provider API findings

### 3.1 Anthropic Messages API

- **Streaming [V]:** SSE with `message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`, `message_delta`, `message_stop`, `ping`, and `error`. Delta types are `text_delta`, `input_json_delta` (`partial_json`), `thinking_delta`, and `signature_delta`. Source: [Streaming messages](https://platform.claude.com/docs/en/build-with-claude/streaming).
- **Tool-call streaming [V]:** a `tool_use` block opens with `input: {}` and its arguments arrive as `input_json_delta` fragments. Concatenate, then parse at `content_block_stop`. Fine-grained streaming is a per-tool field, `eager_input_streaming: true`. It removes server-side buffering, so fragments may be invalid JSON, and a `max_tokens` stop can cut a parameter off mid-value. Source: [Fine-grained tool streaming](https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming).
- **Parallel tool use [V]:** the default allows several `tool_use` blocks per turn. `disable_parallel_tool_use: true` limits it. `tool_choice` takes `auto`, `any`, `tool` (with `name`), or `none`. Source: [Messages API](https://platform.claude.com/docs/en/api/messages).
- **Tool results [V]:** a `tool_result` block (with `tool_use_id`, `content`, `is_error`) goes in a user-role message. There is no tool role.
- **Structured output [V]:** `output_config.format = { type: "json_schema", schema }`. The docs list no beta header for it. Strict tool schemas are a separate flag, `strict: true` on the tool. Whether a JSON format and tools can be used in one request is [U].
- **Images [V]:** `image` blocks with `base64` (`image/jpeg`, `image/png`, `image/gif`, `image/webp`), `url`, or `file` sources. Maximum 8000x8000 px per image. More than 20 images in a request triggers a 3000 px per-side limit. 600 images per request, or 100 for 200k-context models. 128 MB request size on the first-party API. Oversized images are downscaled unless the block sets `oversized_image: "error"`. Source: [Vision](https://platform.claude.com/docs/en/build-with-claude/vision).
- **Model listing [V]:** `GET /v1/models` returns per-model `capabilities` (`image_input`, `pdf_input`, `structured_outputs`, `thinking.types`, `effort`, `context_management`, `server_tools`, `citations`, `batch`), plus `max_input_tokens`, `max_tokens`, `lifecycle` (`active`, `deprecated`, `retired`), and `line`. Pagination with `limit`, `before_id`, `after_id`. Source: [List models](https://platform.claude.com/docs/en/api/models/list).
- **Errors [V]:** `400 invalid_request_error`, `401 authentication_error`, `402 billing_error`, `403 permission_error`, `404 not_found_error`, `409 conflict_error`, `413 request_too_large`, `429 rate_limit_error`, `500 api_error`, `504 timeout_error`, `529 overloaded_error`. Each response carries a `request-id` header. `x-should-retry` and `retry-after` govern retries. Mid-stream errors arrive as `event: error` and do not carry an HTTP status. Source: [Errors](https://platform.claude.com/docs/en/api/errors).
- **Cancellation [U]:** the docs I read describe no cancel endpoint for Messages. Closing the HTTP stream is the only mechanism I found. Whether an aborted request is billed is [U].

### 3.2 OpenAI Responses API

The docs moved from `platform.openai.com` to `developers.openai.com` during this session. The Chat Completions streaming format is not covered by the guides I read, so the adapter targets Responses.

- **Streaming events [V]:** `response.created`, `response.output_item.added`, `response.output_text.delta`, `response.output_text.done`, `response.function_call_arguments.delta`, `response.function_call_arguments.done`, `response.completed`, `response.incomplete`, `response.failed`, `error`. Refusal and reasoning event names exist in the Python type list but their payloads are [U]. Source: [Streaming responses](https://developers.openai.com/api/docs/guides/streaming-responses), [Function calling](https://developers.openai.com/api/docs/guides/function-calling).
- **Tool-call streaming [V]:** `response.output_item.added` opens a `function_call` item with `call_id`, `name` and an empty `arguments`. Fragments arrive in `response.function_call_arguments.delta`, keyed by `output_index`. Parse after `.done`. Source: function-calling guide above.
- **Parallel calls [V/U]:** `parallel_tool_calls` is a request field. Setting it to `false` allows zero or one call per turn. The default value was not stated in the text I could read, so the adapter always sends it explicitly. [U] on the default.
- **Tool choice [V]:** `auto`, `required`, `none`, `{type:"function", name}`, and `{type:"allowed_tools", ...}`.
- **Strict tools [V]:** `strict: true` requires `additionalProperties: false` on every object, and every property must appear in `required`. Optional fields are written as a nullable type. Source: function-calling guide.
- **Structured output [V]:** `text.format = {type:"json_schema", name, schema, strict:true}`. Responses carry a `refusal` field that must be checked before parsing. Source: [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).
- **Tool results [V]:** `function_call_output` items matched by `call_id`. Output is usually a string, but may be an array of image or file objects.
- **Images [V]:** `input_image` with `image_url` (URL or data URL) or `file_id`. `detail` is `low`, `high`, `auto` or `original`, and support depends on the model. PNG, JPEG, WEBP and non-animated GIF. 512 MB per request, 1,500 images, 30,000 patches per image after resizing. Source: [Images and vision](https://developers.openai.com/api/docs/guides/images-vision).
- **Model listing [V]:** `GET /v1/models` returns `id`, `created`, `object`, `owned_by`, and `shutdown_date`. No capability, context or modality fields. Source: [Models list](https://developers.openai.com/api/reference/resources/models/methods/list).
- **Errors [V]:** `400` invalid request (for example `error.param: service_tier`), `401` authentication, `403` region or country, `404` (`model_not_found`), `409` conflict (in the SDK), `422` (in the SDK), `429` split by `error.code` (`rate_limit_exceeded`, `slow_down`, `insufficient_quota`, spend-limit codes, `credit_balance_exhausted`), `500`, `503` (`service_unavailable_error` / `server_is_overloaded`). Retry guidance: honour `Retry-After`, otherwise exponential backoff with jitter. Billing, spend and quota errors are not fixed by retrying. The request-id header name is [U]. Source: [Error codes](https://developers.openai.com/api/docs/guides/error-codes).
- **Cancellation [V]:** `POST /v1/responses/{id}/cancel` applies only to responses created with `background: true`, and is idempotent. A synchronous streamed response is stopped by closing the connection. Source: [Background mode](https://developers.openai.com/api/docs/guides/background).

### 3.3 llama.cpp llama-server

Release status [V] (checked 2026-12-14):
- GitHub `releases/latest` reports `v1.1.1`, published 2026-12-04, not a pre-release. Source: [API](https://api.github.com/repos/ggml-org/llama.cpp/releases/latest), [release page](https://github.com/ggml-org/llama.cpp/releases/tag/v1.1.1).
- Homebrew formula `llama.cpp` reports `stable 1.1.1` (`brew info llama.cpp`, read-only).
- The releases list also shows build-number pre-releases (for example `b13269`, dated 14 Dec). Both schemes are present.
- A search snippet claimed a `v1.0.0` on 13 Nov 2026 that ended build numbering. I could not confirm that against a primary source, and the current data contradicts it. Treat it as unverified.

Endpoints and modes [V] (from [tools/server/README.md](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)):
- OpenAI-compatible `/v1/chat/completions`, `/v1/responses` (converted internally to chat completions), `/v1/embeddings`.
- Anthropic-compatible `/v1/messages`. `tools` require `--jinja`. `tool_choice` accepts `auto`, `any`, `{type:"tool",name}`.
- `GET /models` (router mode) returns `id`, `status.value` (`loaded`, `sleeping`, `downloading`, `incomplete`), and `architecture.input_modalities` and `output_modalities`. `GET /v1/models` returns a single model with `architecture` and `meta`.
- `POST /models/load` and `POST /models/unload` in router mode. Requests route by the body's `model` field. Autoload is on by default.
- `/health` returns 503 while loading and 200 when ready.
- Error body: `{"error": {"code": 503, "message": "Loading model", "type": "unavailable_error"}}` [V, README example]. Error type strings in source [V, [server-common.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-common.cpp)]: `invalid_request_error` (400), `authentication_error` (401), `not_found_error` (404), `permission_error` (403), `not_supported_error` (501), `unavailable_error` (503), `exceed_context_size_error` (400), `server_error` (500).
- Text-only model given an image: `image input is not supported - hint: if this is unexpected, you may need to provide the mmproj` [V, source].

Streaming tool-call arguments [S]: llama.cpp PR #12379 (merged 25 May 2025 per the PR text) streams tool calls and reasoning when `--jinja` is on. The parser re-parses the partial output with a partial-JSON parser, so argument fragments arrive as they are produced. Read via a mirror: [PR #12379](https://github.com/ggml-org/llama.cpp/pull/12379). Issue [#20198](https://github.com/ggml-org/llama.cpp/issues/20198), where non-streaming `tool_calls[].arguments` came back as an object instead of a string, is closed (2026-03-08). The fix is [U]. The adapter accepts both forms.

Tool calling and grammars [V, source]:
- Native tool formats are detected from the chat template. The source lists `COMMON_CHAT_FORMAT_PEG_GEMMA4` (detected by the template string `<|tool_call>call:`) and a Qwen3-Coder XML format, noted in the source as used by "Qwen3.5" ([common/chat.cpp](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.cpp), [common/chat.h](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.h)).
- A tool grammar takes precedence. If a schema (`response_format`) grammar is active and the template also produces a tool grammar, the schema grammar is cleared. The source comment says it is dropped because it "would reject the generation prompt".
- A raw `grammar` together with tools throws "Cannot specify grammar with tools".
- `tool_choice` maps `auto`, `none`, `required`, and a named function (which sets `required` and restricts the allowed set). An empty `allowed_tools` under `required` throws.
- `parallel_tool_calls: true` enables parallel calls. It is disabled by default and only some models support it [V, function-calling doc].
- Tool use requires `--jinja`. Generic tool handling is used for unrecognised templates and costs more tokens [V].
- Extreme KV quantisation (the docs give `-ctk q4_0` as the example) "can substantially degrade the model's tool calling performance" [V, function-calling doc].

Images [V, [multimodal.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md), README]:
- `image_url.url` accepts a remote URL, a base64 data URI, or a local path. Requires an mmproj projector, given by `--mmproj`, or auto-downloaded with `-hf`.
- The projector is offloaded to the GPU by default. `--no-mmproj-offload` keeps it on the CPU.
- Vision families listed: Gemma 3, SmolVLM and SmolVLM2, Pixtral, Qwen2-VL, Qwen2.5-VL, Mistral Small 3.1, InternVL 2.5 and 3, Llama 4 Scout, Moondream2, Gemma 4 (E2B and E4B are in the list, and both have `ggml-org` GGUF repos).
- Qwen3-VL and Qwen3.5 are absent from the docs list, but their architectures are registered in source: `LLM_ARCH_QWEN3VL` ("qwen3vl"), `LLM_ARCH_QWEN35` ("qwen35"), `LLM_ARCH_MISTRAL3` ("mistral3"), `LLM_ARCH_GEMMA4` ("gemma4") [V, [src/llama-arch.cpp](https://github.com/ggml-org/llama.cpp/blob/master/src/llama-arch.cpp)]. Registration is not the same as vision support at runtime. Vision for Qwen3.5 and Qwen3-VL is [U] at runtime.

Structured output [V]:
- `response_format` with `type: "json_schema"` is accepted, as is the wrapped `json_schema` object. A `--json-schema` server flag and `json_schema` on `/completion` exist [V, README].
- The grammar is applied only when no tool grammar is active (section 4.3 above).

Context and cache [V]:
- `-c/--ctx-size` (0 = from the model). `-np/--parallel` (default -1, auto). `-cram/--cache-ram` default 8192 MiB. This is a RAM cap for the prompt cache, and it matters on a 16 GB machine (see the models doc). `--cache-reuse`, `-fa`, `-ctk`, `-ctv`, `-ngl`, `--threads-http`, `--metrics`, `--api-key` (or `LLAMA_API_KEY`), `--host` (default `127.0.0.1`), `--port` (README default 9931; confirm with `--help` on the installed build).

Cancellation [S]: the cancellable-request change (PR #11285) adds an `is_connection_closed` check, and cancels tasks when the client disconnects or a streaming write fails. Read via a search snippet, not the diff. A later fix (PR #18459, "handle closed connection for tasks") was reported as merged in late 2025, unverified. A fork has a bug where a disconnect cancels another client's generation (ik_llama.cpp, not mainline). Current mainline behaviour is [U] until tested. Add an integration test when a model is installed.

## 4. Capability matrix

Legend: Y = supported and verified, S = supported per secondary source, N = not supported, ? = unknown. `[cfg]` = must come from the config table, not from the provider.

| Capability | Anthropic Messages | OpenAI Responses | llama-server (`/v1/chat/completions`) |
|---|---|---|---|
| Streaming text | Y (SSE events, section 3.1) | Y (`response.output_text.delta`) | Y (SSE chunks, OpenAI format) |
| Streamed tool-call arguments | Y (`input_json_delta`, `eager_input_streaming` per tool) | Y (`function_call_arguments.delta`) | S (PR #12379, needs `--jinja`) |
| Parallel tool calls | Y (default on; `disable_parallel_tool_use`) | Y (`parallel_tool_calls`; default ?) | Y (`parallel_tool_calls: true`, off by default, model-dependent) |
| tool_choice auto / none / required / named | Y / Y / Y (`any`) / Y (`tool`) | Y / Y / Y / Y | Y / Y / Y / Y (source) |
| Native tool calling | Y | Y | Y when `--jinja` and the template is recognised; generic fallback otherwise |
| Strict tool schema | Y (`strict: true`) | Y (`strict: true`, additionalProperties false) | N as a guarantee (grammar only applies when no tool grammar is active) |
| Structured output (JSON schema) | Y (`output_config.format`) | Y (`text.format`, strict) | Y (grammar, `response_format` or `--json-schema`) |
| Structured output + tools in one request | ? | ? (not tested in this session) | N (schema grammar dropped when tool grammar active; raw grammar rejected) |
| Image input | Y (base64, url, file) | Y (URL, data URL, file_id; `detail`) | Y when mmproj loaded (`image_url`, base64 data URI) |
| Image limits | 8000x8000 px per image; 600 per request (100 at 200k ctx); 128 MB request | 512 MB; 1,500 images; 30,000 patches per image | [U]: no documented limit; `--image-min/max-tokens` not in docs |
| Reasoning / thinking blocks | Y (`thinking`, signature must round-trip) | S (reasoning events, payload [U]) | S (`reasoning_content`, `--reasoning-format`) |
| Model listing | Y (`GET /v1/models`, per-model `capabilities`) | Y, but ids only | Y (`GET /models` in router mode; `/v1/models` single model) |
| Capability discovery | Y, provider-reported | [cfg] (static table) | Y, probed: `architecture.input_modalities`, `/props` template data |
| Context window in listing | Y (`max_input_tokens`) | N | Y (`meta.n_ctx_train`, and `-c` at runtime) |
| Error codes | Y (type strings, section 3.1) | Y (`error.type`, `error.code`) | Y (`error.type` strings from source) |
| Retry guidance | Y (`x-should-retry`, `retry-after`) | Y (`Retry-After`, backoff) | [U]: `unavailable_error` 503 while loading; no retry header documented |
| Request id | Y (`request-id` header) | [U] | [U] |
| Cancellation | Close stream (cancel endpoint: none found) | Close stream; `POST /responses/{id}/cancel` for background only | Client disconnect (S, PR #11285); current build [U] |
| Timeouts | Client-side; `timeout_error` 504 | Client-side | `-to/--timeout` (default 3600 s) |

## 5. Internal schema

The full code is in `poc/P0-11/schema-adapters/src/types.ts`. The contract, reproduced in short form:

```ts
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; source: ImageSource }
  | { type: 'tool_call'; callId: string; name: string; input: JsonValue }      // input is parsed, never a raw string
  | { type: 'tool_result'; callId: string; isError?: boolean; content: ToolResultPart[] }
  | { type: 'reasoning'; text: string; provider?: ProviderId; signature?: string };

export type Message =
  | { role: 'user'; content: ContentPart[] }
  | { role: 'assistant'; content: ContentPart[] }
  | { role: 'tool'; content: ContentPart[] };   // tool_result parts only

export type LLMStreamEvent =
  | { type: 'start'; model: string; requestId?: string }
  | { type: 'text_delta'; index: number; text: string }
  | { type: 'reasoning_delta'; index: number; text: string }
  | { type: 'tool_call_start'; index: number; callId: string; name: string }
  | { type: 'tool_call_args_delta'; index: number; callId: string; partialJson: string }
  | { type: 'tool_call_end'; index: number; callId: string; args: ParsedArgs }   // ok, or raw kept
  | { type: 'usage'; inputTokens?: number; outputTokens?: number }
  | { type: 'finish'; reason: FinishReason; rawReason?: string }
  | { type: 'error'; error: LLMError };

export interface LLMCapabilities {
  streaming: boolean; tools: boolean; parallelToolCalls: boolean; toolArgStreaming: boolean;
  toolChoice: { auto: boolean; required: boolean; named: boolean; none: boolean };
  structuredOutput: 'none' | 'provider-strict' | 'grammar';
  structuredOutputWithTools: boolean;
  imageInput: boolean; reasoningBlocks: boolean; contextWindowTokens?: number;
}

export interface LLMProvider {
  readonly id: ProviderId;
  getCapabilities(model: string): Promise<LLMCapabilities>;   // async: llama.cpp probes the server
  getModels(): Promise<LLMModel[]>;
  generate(req: LLMRequest): Promise<LLMResponse>;            // implemented as collect(stream(req))
  stream(req: LLMRequest): AsyncIterable<LLMStreamEvent>;
}
```

Design notes:
- **`generate()` is derived from `stream()`** through one shared `collect()` function, so the two paths cannot disagree. This is tested.
- **Tool arguments are never silently dropped.** A call whose JSON does not parse becomes `{ INVALID_JSON: raw }` in the message (the Anthropic docs recommend the same wrapper) and the event carries `ok: false`. The tool runner returns an `is_error` result so the model can retry.
- **`tool_call_args_delta` carries raw fragments** and says so. Only `tool_call_end` carries a parsed value.
- **`ContentPart` has no `system` role.** The system prompt is a request field. Anthropic and Responses take it at the top level, and llama.cpp receives it as the first message.
- **`StreamEvent.index` is the content-block index for text and tool calls.** Adapters map their own indices onto it. llama.cpp uses 0 for text and 100+ for tool calls in the PoC, which is an arbitrary choice.

## 6. Adapter mapping and awkward cases

| Internal | Anthropic | OpenAI Responses | llama-server chat completions |
|---|---|---|---|
| system | top-level `system` | top-level `instructions` | first message `role: system` |
| user text / image | `text` / `image` block (`base64` or `url`) | `input_text` / `input_image` | `content` string, or parts with `image_url` |
| assistant text | `text` block | `output_text` in an assistant message | `content` string |
| tool_call | `tool_use` block (`input` object) | `function_call` item (`arguments` JSON string) | `tool_calls[]` (`arguments` JSON string) |
| tool_result | `tool_result` block inside a **user** message | `function_call_output` item (`call_id`, `output`) | separate `role: tool` message with `tool_call_id` |
| reasoning | `thinking` block with `signature` (must round-trip) | reasoning item (passed back with tool outputs, per the function-calling guide) | `reasoning_content`; round-trip requirement [U] |
| tools | `input_schema`, `strict`, `eager_input_streaming` | `type: function`, `parameters`, `strict` | `type: function`, `function.parameters` |
| tool_choice | `any` for required | `required` | `required` |
| parallel off | `disable_parallel_tool_use` | `parallel_tool_calls: false` | `parallel_tool_calls: false` |
| JSON schema | `output_config.format` | `text.format` (strict) | `response_format` (grammar) |

Awkward cases, with the decision taken:

1. **No tool role (Anthropic).** Tool results are user-role blocks. The adapter moves them to a user message and merges consecutive same-role turns, which the docs say the API does anyway. Tested.
2. **Arguments as strings or objects.** OpenAI-style APIs send `arguments` as a JSON string. Anthropic sends `input` as an object, with fragments only while streaming. llama.cpp has sent objects in at least one build (#20198). The adapter always normalises to a parsed `JsonValue`. Tested.
3. **Truncated or invalid arguments.** A `max_tokens` stop or a fine-grained fragment can be invalid JSON. The adapter keeps the raw string under `INVALID_JSON` and marks the event. Tested with a `max_tokens` cut.
4. **Errors that arrive mid-stream.** Anthropic's `event: error` and Responses' `response.failed` have no HTTP status. The adapter maps them to `LLMError` with `status` undefined and uses the type string for retry. Tested for `overloaded_error`.
5. **Thinking round trip.** The Anthropic docs say `thinking` blocks and their `signature` are passed back unmodified (the Messages reference, section 3.1). The schema keeps the signature. The Responses function-calling guide says reasoning items returned with tool calls must be passed back with the outputs. The docs I read give no round-trip rule for llama.cpp, so that is [U]. Tested for Anthropic only.
6. **Image support varies per model, not per provider.** Anthropic lists it per model. OpenAI has a per-model `detail` table in the docs. llama.cpp depends on whether an mmproj is loaded, which is a launch-time choice. The capability gate runs against the resolved model, so a text-only llama model gets a clear `unsupported_capability` error instead of a server 400.
7. **Schema plus tools.** Both Anthropic and OpenAI accept a JSON format and tools in principle, but the combination is [U] for Anthropic and not tested for OpenAI in this session. llama.cpp does not support it. The gate marks it as unsupported for llama.cpp and the planner uses the `submit_plan` pattern for all providers, so the same code path runs everywhere.
8. **Parallel calls defaults.** Anthropic defaults to parallel on, llama.cpp to off, OpenAI is [U]. The request sets the flag explicitly, so the planner does not depend on defaults.

## 7. Provider contract details

- **`getCapabilities(model)`** is async. Anthropic reads `GET /v1/models` (cached). OpenAI reads a config table, tagged `config`. llama.cpp probes `/models` (router) or `/v1/models` and `/props`, and uses the `input_modalities` array for image support. A capability that cannot be probed stays `false` with source `config`, and the UI says so.
- **`getModels()`** returns `LLMModel[]` with `capabilitySource`. The user chooses a model per role (planning, operations, vision), as spec 10.6 requires. Roles map to `{ provider, model }` in config.
- **`stream()`** is the primary method. It must yield `start`, zero or more deltas, one `finish` or `error`, and nothing after either.
- **Cancellation.** The backend passes the request's `AbortSignal` to the upstream `fetch`. Aborting ends the stream with `finish: 'cancelled'`. It is not an error, so the UI does not show a red banner.
- **Timeouts.** `timeoutMs` covers time to first event and an idle timeout between events, not total generation time, because local generation can be slow but steady.
- **Retries.** Only retryable codes (`rate_limited`, `overloaded`, `timeout`, `server`) are retried, with the provider's guidance (`retry-after`, `Retry-After`) or exponential backoff. Connection errors are retried once. Nothing is retried after the first token has reached the UI, to avoid duplicated tool calls. This is my design choice; it is not from a provider doc.
- **Model switching without changing conversation architecture** (spec 5.5): the conversation stores internal messages only. Switching provider or model rebuilds the wire body from the internal messages. A reasoning block from one provider is dropped when the target provider differs (`provider` field on the part).

## 8. Where credentials live

| Option | Keys in browser | Key storage | Fit | Verdict |
|---|---|---|---|---|
| A. Local Node backend on `127.0.0.1`, owns adapters | No | macOS Keychain via `/usr/bin/security find-generic-password -s <service> -a <account> -w` (flags verified with `security find-generic-password -h`), env var fallback | Local-first, no new infrastructure, keeps llama `--api-key` server-side, no CORS | **Recommended** |
| B. Electron or Tauri shell with the same backend in-process | No | OS secure storage (API not researched in depth) | Strong packaging story | Defer to packaging. Keep the backend boundary so this stays possible |
| C. Vite dev-server middleware only | No | Env files | Easy for development | Acceptable for dev, must not ship |
| D. Hosted proxy (Cloudflare Worker or similar) | No | Provider secret store | Works from any device | Rejected for v1: adds an account and hosted infrastructure, against local-first |
| E. Keys typed into the browser and kept in localStorage or IndexedDB | **Yes** | Browser storage | Simplest | **Rejected**: violates spec 5.5 "keep credentials out of browser code" |
| F. Browser calls llama-server directly | No cloud key | Local `--api-key` in page | Avoids one hop | Rejected: exposes the local key to the page, needs CORS handling, and bypasses the adapter boundary |

Recommendation details (inference from the verified facts plus the engineering rules):
- Backend port and path are one config value; the browser calls only `same-origin /api/ai/*`.
- Keys are read once at start-up, held in process memory, never logged, and never sent back to the browser. Error messages must not echo headers.
- The backend binds to `127.0.0.1` only, and rejects requests whose `Origin` is not the app origin (a DNS-rebinding guard; the llama.cpp release notes mention similar hardening but I did not verify the notes).
- Use an allow-list of models from config, so a prompt cannot make the backend call an arbitrary model name.
- No keys in the repository. `.env` files stay in `.gitignore`.

## 9. Proof of concept and test evidence

Location: `poc/P0-11/schema-adapters/`. Run `npm install` then `npm test` in that directory.

Result on 2026-12-14 (Node v25.9.0, TypeScript from npm):
- `tsc -p tsconfig.json` builds with no errors.
- `node --test` runs 16 tests, 16 pass, 0 fail. Tests cover:
  - Anthropic: parallel `tool_use` reassembly from fragments; `max_tokens` cut keeps the call as `INVALID_JSON`; mid-stream `overloaded_error` mapping; HTTP error type mapping; outbound tool_result placement and `tool_choice` mapping; same-role merge; thinking signature round-trip.
  - OpenAI Responses: two function calls keyed by `output_index`; `response.incomplete` with `max_output_tokens` mapped to `length`; outbound `function_call_output` matched by `call_id`.
  - llama.cpp: tool calls keyed by `index` with fragmented arguments; object-valued arguments accepted; `exceed_context_size_error` mapped to `context_too_long`; `unavailable_error` retryable; outbound `tool_call_id` and JSON-string arguments.
  - Capability gate: image on a text-only model rejected before any request; schema plus tools rejected for llama.cpp.

What the PoC does not prove:
- No network calls. The adapters are tested on fixtures written from the documented shapes, not from live traffic.
- The llama.cpp chunk shape is the OpenAI format that llama-server mirrors. It is not checked against a running server, because llama-server is not installed.
- The OpenAI Responses fixtures follow the guide prose (names and `output_index`); field placement for `response.output_text.delta` and `response.completed` is [U] beyond what the guides state.

## 10. Risks and open questions

1. **llama.cpp runtime behaviour is unverified** for: tool-call reliability per model, streamed arguments in the installed build, `--jinja` template detection for Gemma 4 and Qwen3.5, Qwen3.5 and Qwen3-VL vision, client-disconnect cancellation, and router-mode swap latency. All need a benchmark mission (see `LOCAL_AI_MODELS.md`, section 7).
2. **Schema plus tools on each provider** is [U] for Anthropic and OpenAI. Keep the `submit_plan` pattern as the default until tested.
3. **OpenAI model capabilities** come from a config table and can go stale. Add a test that fails when the table lists a model the API no longer returns.
4. **Anthropic cancellation billing** is [U].
5. **llama.cpp release history** is inconsistent across sources. Pin a build tag in the backend's setup notes and record it in `docs/notes/PROGRESS.md` once installed.
6. **Chat Completions for OpenAI** is not implemented. Only Responses is covered. Fine for v1 if OpenAI is a fallback rather than the default.
7. **Interface deviation from spec 5.5:** `getCapabilities` is async, and `generate` is derived from `stream`. Both are deliberate and should be confirmed by the orchestrator, because the spec text is a sketch.

## 11. Sources

Verified primary sources (read this session):
- Anthropic: [Streaming messages](https://platform.claude.com/docs/en/build-with-claude/streaming), [Messages API](https://platform.claude.com/docs/en/api/messages), [Fine-grained tool streaming](https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming), [Errors](https://platform.claude.com/docs/en/api/errors), [List models](https://platform.claude.com/docs/en/api/models/list), [Vision](https://platform.claude.com/docs/en/build-with-claude/vision)
- OpenAI: [Streaming responses](https://developers.openai.com/api/docs/guides/streaming-responses), [Function calling](https://developers.openai.com/api/docs/guides/function-calling), [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [Images and vision](https://developers.openai.com/api/docs/guides/images-vision), [Models list](https://developers.openai.com/api/reference/resources/models/methods/list), [Responses reference](https://developers.openai.com/api/reference/resources/responses), [Error codes](https://developers.openai.com/api/docs/guides/error-codes), [Background mode](https://developers.openai.com/api/docs/guides/background)
- llama.cpp: [server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [function calling](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md), [multimodal](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md), [common/chat.h](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.h), [common/chat.cpp](https://github.com/ggml-org/llama.cpp/blob/master/common/chat.cpp), [server-common.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-common.cpp), [src/llama-arch.cpp](https://github.com/ggml-org/llama.cpp/blob/master/src/llama-arch.cpp), [v1.1.1 release](https://github.com/ggml-org/llama.cpp/releases/tag/v1.1.1), [releases API](https://api.github.com/repos/ggml-org/llama.cpp/releases/latest)
- Secondary (read through mirrors or search): [PR #12379](https://github.com/ggml-org/llama.cpp/pull/12379) (streaming tool calls), [PR #11285](https://github.com/ggml-org/llama.cpp/pull/11285) (cancellable requests), [issue #20198](https://github.com/ggml-org/llama.cpp/issues/20198) (closed)
- Local: `/usr/bin/security` flags checked with `security find-generic-password -h`; `brew info llama.cpp`.
