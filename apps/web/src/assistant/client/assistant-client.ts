// Browser client for the local AI backend (ADR-003). It knows the backend's routes and nothing about providers.
// No API key is ever sent to or received from this client. Every call takes an optional AbortSignal, and each
// call has a timeout, so a hung backend cannot leave the page in a permanent "replying" state.

import type { LLMModel, Message, ToolDef } from '@cad/ai';
import { SseParser } from '../protocol/sse';
import { parseTurnFrame, ProtocolError, type TurnEnd, type TurnFrame } from '../protocol/events';
import {
  parseErrorBody,
  parseHealth,
  parseLlamaView,
  parseModels,
  parseProviders,
  type Health,
  type LlamaView,
  type ProviderChoice,
  type ProviderInfo,
} from '../protocol/responses';
import { AssistantError, abortedError, httpError, timeoutError, unreachableError } from './errors';

/** The body of POST /api/chat/stream. Field names match the backend's parseChatBody. */
export interface TurnBody {
  requestId: string;
  provider: ProviderChoice;
  model: string;
  system?: string;
  messages: Message[];
  maxOutputTokens?: number;
  thinking?: 'off' | 'on';
  /** For local models only. Some cloud services refuse it. */
  temperature?: number;
  tools?: ToolDef[];
}

export interface CallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface StreamOptions {
  signal: AbortSignal;
  onFrame: (frame: TurnFrame) => void;
}

export interface AssistantClient {
  readonly baseUrl: string;
  health(opts?: CallOptions): Promise<Health>;
  providers(opts?: CallOptions): Promise<ProviderInfo[]>;
  models(provider: ProviderChoice, opts?: CallOptions): Promise<LLMModel[]>;
  localStatus(opts?: CallOptions): Promise<LlamaView>;
  startLocalModel(modelId: string, opts?: CallOptions): Promise<LlamaView>;
  stopLocalModel(opts?: CallOptions): Promise<LlamaView>;
  /** Resolves with the closing event once the backend has finished the turn. Rejects with AssistantError. */
  streamTurn(body: TurnBody, opts: StreamOptions): Promise<TurnEnd>;
  /** Asks the backend to stop a running turn. Returns false if it could not be asked. Never throws. */
  cancelTurn(requestId: string): Promise<boolean>;
}

export interface AssistantClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /** Longest silence allowed between reply chunks, in ms. A local model can think for a while before its first token. */
  idleTimeoutMs?: number;
  /** Timeout for ordinary calls, in ms. */
  defaultTimeoutMs?: number;
}

const DEFAULT_IDLE_MS = 120_000;
const DEFAULT_CALL_MS = 15_000;
/** The backend's own start limit is 180 s, so a start call gets a little longer. */
export const START_TIMEOUT_MS = 200_000;

export function createAssistantClient(opts: AssistantClientOptions): AssistantClient {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const fetchFn: typeof fetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const idleMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_MS;
  const callMs = opts.defaultTimeoutMs ?? DEFAULT_CALL_MS;

  /**
   * One AbortController that follows the caller's signal and an optional timer, and records which one fired first.
   * Streams re-arm the timer on every chunk, so the timer measures silence rather than total time.
   */
  function linked(signal: AbortSignal | undefined, timeoutMs?: number) {
    const ctl = new AbortController();
    let reason: 'user' | 'timeout' | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abortWith = (r: 'user' | 'timeout') => {
      if (reason === undefined) reason = r;
      ctl.abort();
    };
    const rearm = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => abortWith('timeout'), ms);
    };
    const onUser = () => abortWith('user');
    if (timeoutMs !== undefined) rearm(timeoutMs);
    if (signal?.aborted) onUser();
    else signal?.addEventListener('abort', onUser, { once: true });
    return {
      signal: ctl.signal,
      reason: () => reason,
      rearm,
      cancel: () => abortWith('user'),
      dispose: () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onUser);
      },
    };
  }

  /** Parses a body. A ProtocolError from a parser becomes an AssistantError, so callers handle one error type. */
  function parsed<T>(raw: unknown, parse: (v: unknown) => T): T {
    try {
      return parse(raw);
    } catch (e) {
      if (e instanceof ProtocolError) throw new AssistantError({ kind: 'protocol', message: e.message });
      throw e;
    }
  }

  function callFailure(e: unknown, reason: 'user' | 'timeout' | undefined): AssistantError {
    if (reason === 'user') return abortedError();
    if (reason === 'timeout') return timeoutError();
    if (e instanceof AssistantError) return e;
    if (isAbortError(e)) return abortedError();
    return unreachableError(base);
  }

  /** Failure while the reply is streaming. A network error here means the connection dropped, not that the backend is down. */
  function streamFailure(e: unknown, reason: 'user' | 'timeout' | undefined): AssistantError {
    if (reason === 'user') return abortedError();
    if (reason === 'timeout') return timeoutError();
    if (e instanceof AssistantError || e instanceof ProtocolError) {
      return e instanceof AssistantError ? e : new AssistantError({ kind: 'protocol', message: 'The backend sent a reply this page cannot read.' });
    }
    return new AssistantError({ kind: 'dropped', message: 'The connection to the backend ended before the reply finished.' });
  }

  async function readJsonBody(res: Response): Promise<unknown> {
    const text = await res.text();
    if (text === '') return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AssistantError({ kind: 'protocol', message: 'The backend answered with text that is not JSON.' });
    }
  }

  async function errorFrom(res: Response): Promise<AssistantError> {
    let body: { code?: string; message?: string } = {};
    try {
      body = parseErrorBody(await readJsonBody(res));
    } catch {
      // A non-JSON error body still yields the status.
    }
    return httpError(res.status, body.code, body.message);
  }

  async function call(path: string, init: { method: 'GET' | 'POST'; body?: unknown }, o: CallOptions = {}): Promise<unknown> {
    const link = linked(o.signal, o.timeoutMs ?? callMs);
    const headers: Record<string, string> = {};
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    try {
      let res: Response;
      try {
        res = await fetchFn(`${base}${path}`, {
          method: init.method,
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: link.signal,
          credentials: 'omit',
          cache: 'no-store',
        });
      } catch (e) {
        throw callFailure(e, link.reason());
      }
      if (!res.ok) throw await errorFrom(res);
      try {
        return await readJsonBody(res);
      } catch (e) {
        if (e instanceof AssistantError && e.kind === 'protocol') throw e;
        throw callFailure(e, link.reason());
      }
    } finally {
      link.dispose();
    }
  }

  return {
    baseUrl: base,

    async health(o) {
      return parsed(await call('/api/health', { method: 'GET' }, o), parseHealth);
    },

    async providers(o) {
      return parsed(await call('/api/providers', { method: 'GET' }, o), parseProviders);
    },

    async models(provider, o) {
      return parsed(await call(`/api/providers/${provider}/models`, { method: 'GET' }, o), parseModels);
    },

    async localStatus(o) {
      return parsed(await call('/api/llama/status', { method: 'GET' }, o), parseLlamaView);
    },

    async startLocalModel(modelId, o) {
      const body = await call('/api/llama/start', { method: 'POST', body: { modelId } }, { timeoutMs: START_TIMEOUT_MS, ...o });
      return parsed(body, parseLlamaView);
    },

    async stopLocalModel(o) {
      return parsed(await call('/api/llama/stop', { method: 'POST', body: {} }, o), parseLlamaView);
    },

    async streamTurn(body, o) {
      const link = linked(o.signal);
      link.rearm(idleMs);
      let end: TurnEnd | undefined;
      try {
        let res: Response;
        try {
          res = await fetchFn(`${base}/api/chat/stream`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
            body: JSON.stringify(body),
            signal: link.signal,
            credentials: 'omit',
            cache: 'no-store',
          });
        } catch (e) {
          throw callFailure(e, link.reason());
        }
        if (!res.ok) throw await errorFrom(res);
        const type = res.headers.get('content-type') ?? '';
        if (!type.startsWith('text/event-stream') || !res.body) {
          throw new ProtocolError('the backend did not start a reply stream');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseParser();
        let finished = false;
        while (!finished) {
          let next: ReadableStreamReadResult<Uint8Array>;
          try {
            next = await reader.read();
          } catch (e) {
            throw streamFailure(e, link.reason());
          }
          if (next.done) break;
          link.rearm(idleMs);
          for (const msg of parser.push(decoder.decode(next.value, { stream: true }))) {
            const frame = parseTurnFrame(msg);
            if (!frame) continue; // an event this page does not know
            o.onFrame(frame);
            if (frame.type === 'end') {
              end = frame;
              finished = true;
              break;
            }
          }
        }
        if (!end) throw streamFailure(undefined, link.reason());
        void reader.cancel().catch(() => undefined);
        return end;
      } catch (e) {
        if (e instanceof ProtocolError) throw new AssistantError({ kind: 'protocol', message: e.message });
        throw e;
      } finally {
        link.dispose();
        if (!end) link.cancel();
      }
    },

    async cancelTurn(requestId) {
      try {
        const res = await fetchFn(`${base}/api/chat/cancel/${encodeURIComponent(requestId)}`, {
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}

function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}
