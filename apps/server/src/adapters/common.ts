// Shared adapter plumbing: a reducer contract for provider streams, one driver that turns an HTTP
// SSE body into internal stream events, and HTTP error classification. No wire shape leaves this folder.

import { LLMError, type LLMErrorCode, type LLMStreamEvent, type ProviderId } from '@cad/ai';
import { parseSse, type SseMessage } from '../sse.js';
import { redact } from '../logger.js';

// Turns raw SSE messages from one provider into internal events. One reducer per request.
export interface StreamReducer {
  handle(msg: SseMessage): LLMStreamEvent[];
  // Called when the body ends. Returns the closing events, or a connection error if no terminal event arrived.
  end(): LLMStreamEvent[];
  readonly finished: boolean;
}

export interface AdapterContext {
  provider: ProviderId;
  secrets: () => string[]; // scrub targets for any text that reaches an error
  signal?: AbortSignal;
}

export function cancelledError(provider: ProviderId): LLMError {
  return new LLMError('cancelled', 'the request was cancelled', { provider, retryable: false });
}

export function connectionError(provider: ProviderId, message: string): LLMError {
  return new LLMError('connection', message, { provider, retryable: true });
}

// Drives a reducer over an HTTP response body. Stops early when the reducer reports a terminal event.
export async function* driveStream(res: Response, reducer: StreamReducer, ctx: AdapterContext): AsyncGenerator<LLMStreamEvent> {
  if (!res.body) {
    yield { type: 'error', error: connectionError(ctx.provider, 'the response had no body') };
    return;
  }
  try {
    for await (const msg of parseSse(res.body as AsyncIterable<Uint8Array>)) {
      if (msg.data === '') continue;
      for (const ev of reducer.handle(msg)) yield ev;
      if (reducer.finished) return;
    }
  } catch (e) {
    if (ctx.signal?.aborted) {
      yield { type: 'error', error: cancelledError(ctx.provider) };
    } else {
      const msg = e instanceof Error ? e.message : String(e);
      yield { type: 'error', error: connectionError(ctx.provider, `the stream was interrupted: ${redact(msg, ctx.secrets())}`) };
    }
    return;
  }
  if (ctx.signal?.aborted) {
    yield { type: 'error', error: cancelledError(ctx.provider) };
    return;
  }
  for (const ev of reducer.end()) yield ev;
}

export interface ErrorBody {
  type?: string; // the error "type" field, e.g. Anthropic "overloaded_error" or OpenAI "requests"
  code?: string; // the error "code" field, e.g. OpenAI "rate_limit_exceeded"; more specific when present
  message: string;
  requestId?: string;
}

const ERROR_BODY_BYTES = 4096;

// Reads at most ERROR_BODY_BYTES of an error body. The read stops at the limit, so an endless body cannot
// grow memory or hold the request open. Provider error text is scrubbed before it is kept.
export async function readErrorBody(res: Response, secrets: string[]): Promise<ErrorBody> {
  const text = await readBounded(res, ERROR_BODY_BYTES);
  const requestId = res.headers.get('request-id') ?? res.headers.get('x-request-id') ?? undefined;
  let type: string | undefined;
  let code: string | undefined;
  let message = `HTTP ${res.status}`;
  try {
    const j = JSON.parse(text) as { error?: { type?: unknown; code?: unknown; message?: unknown } | string };
    if (typeof j.error === 'object' && j.error !== null) {
      if (typeof j.error.type === 'string') type = j.error.type;
      if (typeof j.error.code === 'string') code = j.error.code;
      if (typeof j.error.message === 'string') message = j.error.message;
    } else if (typeof j.error === 'string') {
      message = j.error;
    }
  } catch {
    if (text.trim() !== '') message = text.trim().slice(0, 300);
  }
  const out: ErrorBody = { message: redact(message, secrets).slice(0, 500) };
  if (type !== undefined) out.type = type;
  if (code !== undefined) out.code = code;
  if (requestId !== undefined) out.requestId = requestId;
  return out;
}

async function readBounded(res: Response, limit: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    while (total < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const take = value.byteLength > limit - total ? value.subarray(0, limit - total) : value;
      total += take.byteLength;
      out += decoder.decode(take, { stream: total < limit });
    }
  } catch {
    // A broken body keeps whatever arrived before the error.
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out;
}

// Classifies an HTTP error. A known provider code or type wins; otherwise the status decides.
export function httpError(
  provider: ProviderId,
  status: number,
  body: ErrorBody,
  table: Record<string, { code: LLMErrorCode; retryable: boolean }>,
): LLMError {
  const byCode = body.code !== undefined ? table[body.code] : undefined;
  const byType = body.type !== undefined ? table[body.type] : undefined;
  const byStatus: { code: LLMErrorCode; retryable: boolean } =
    status === 401 ? { code: 'auth', retryable: false }
    : status === 403 ? { code: 'permission', retryable: false }
    : status === 404 ? { code: 'not_found', retryable: false }
    : status === 413 ? { code: 'invalid_request', retryable: false }
    : status === 429 ? { code: 'rate_limited', retryable: true }
    : status === 503 || status === 529 ? { code: 'overloaded', retryable: true }
    : status >= 500 ? { code: 'server', retryable: true }
    : status === 400 ? { code: 'invalid_request', retryable: false }
    : { code: 'unknown', retryable: false };
  const m = byCode ?? byType ?? byStatus;
  const detail: { provider: ProviderId; status: number; retryable: boolean; providerType?: string; requestId?: string } = {
    provider,
    status,
    retryable: m.retryable,
  };
  const providerType = body.code ?? body.type;
  if (providerType !== undefined) detail.providerType = providerType;
  if (body.requestId !== undefined) detail.requestId = body.requestId;
  return new LLMError(m.code, body.message, detail);
}

// Builds the JSON bodies every adapter sends. Keys and provider URLs are never part of a body.
export function jsonBody(v: unknown): string {
  return JSON.stringify(v);
}
