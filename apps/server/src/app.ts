// HTTP application: routes, guard, stream registry and the SSE relay. Dependencies are injected, so the
// tests run the whole app against fake providers and a fake llama manager.
//
// Routes (all under /api, all loopback):
//   GET  /api/health                      liveness, llama state, and where each key came from (never the key)
//   GET  /api/providers                   providers and whether each is usable now
//   GET  /api/providers/:id/models        models with capabilities (cloud providers call their models API)
//   GET  /api/llama/status                llama state and the configured local models
//   POST /api/llama/start   {modelId}     start one local model, stopping any other
//   POST /api/llama/stop                  stop the local model
//   POST /api/chat/stream   {...}         one model turn, streamed as SSE (LLMStreamEvent objects)
//   POST /api/chat/cancel/:requestId      cancel a running turn
//   POST /mcp                             an outside assistant (Claude Code) calls a CAD tool; never from a web page
//   GET  /api/connector/stream            the open app listens for those calls
//   POST /api/connector/answer {id,...}   the open app answers one

import type { IncomingMessage, ServerResponse } from 'node:http';
import { LLMError, type LLMProvider, type LLMStreamEvent, type ProviderId } from '@cad/ai';
import type { AiConfig } from './config.js';
import type { KeyStore, KeySource } from './keys.js';
import { redact, type Logger } from './logger.js';
import { guard, readJson, send, type Policy } from './security.js';
import { formatSse } from './sse.js';
import type { Connector } from './connector.js';
import { parseChatBody, PROVIDERS, type RequestLimits } from './requests.js';
import type { LlamaManager, LlamaState } from './llama/manager.js';

export interface AppDeps {
  config: AiConfig;
  keys: KeyStore;
  providers: Partial<Record<ProviderId, LLMProvider>>;
  llama: LlamaManager;
  logger: Logger;
  limits?: RequestLimits;
  /** Absent: outside assistants cannot connect. */
  connector?: Connector;
}

export interface App {
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
  activeStreams(): number;
  cancelAll(): void;
}

const SMALL_BODY = 4096;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function createApp(deps: AppDeps): App {
  const policy: Policy = {
    port: deps.config.server.port,
    allowedOrigins: deps.config.server.allowedOrigins,
    maxBodyBytes: deps.config.server.maxBodyBytes,
  };
  const limits = deps.limits ?? { maxImageBase64Chars: 12 * 1024 * 1024 };
  const streams = new Map<string, AbortController>();
  const secrets = () => deps.keys.knownSecrets();

  // Health reads the cached presence only. It never reads the Keychain per request.
  async function sourceOf(p: 'anthropic' | 'openai'): Promise<KeySource> {
    return deps.keys.status(p);
  }

  // The reason shown for a provider with no usable key. A locked or denied Keychain is not "no API key".
  function noKeyReason(src: KeySource): string {
    return src === 'unavailable' ? 'Keychain locked or access denied' : 'no API key';
  }

  async function providerList() {
    const anthropic = await sourceOf('anthropic');
    const openai = await sourceOf('openai');
    const st = deps.llama.status();
    return [
      { id: 'anthropic', displayName: 'Anthropic', available: anthropic !== 'none' && anthropic !== 'unavailable', reason: anthropic === 'env' || anthropic === 'keychain' ? undefined : noKeyReason(anthropic) },
      { id: 'openai', displayName: 'OpenAI', available: openai !== 'none' && openai !== 'unavailable', reason: openai === 'env' || openai === 'keychain' ? undefined : noKeyReason(openai) },
      {
        id: 'llamacpp',
        displayName: 'Local model (llama.cpp)',
        available: st.status === 'ready',
        reason: st.status === 'ready' ? undefined : `local model is ${st.status}`,
      },
    ];
  }

  function llamaView(st: LlamaState) {
    return {
      state: st,
      // hasVision follows the capability flag, which is the one the adapter enforces. A projector file alone
      // does not make a model able to see images. Where a projector is installed but image input is not tested,
      // the view says so.
      models: deps.config.llama.models.map((m) => ({
        id: m.id,
        displayName: m.displayName,
        capabilities: m.capabilities,
        hasVision: m.capabilities.imageInput,
        ...(!m.capabilities.imageInput && m.mmproj !== undefined ? { imageInputNote: 'not tested' } : {}),
      })),
    };
  }

  function llamaFailureText(reason: string): string {
    return redact(reason, secrets());
  }

  // Serialises an event for the browser. LLMError is a class, so its fields are copied out explicitly.
  function eventPayload(ev: LLMStreamEvent): Record<string, unknown> {
    if (ev.type !== 'error') return { ...ev } as Record<string, unknown>;
    const e = ev.error;
    const out: Record<string, unknown> = {
      code: e.code,
      message: redact(e.message, secrets()).slice(0, 1000),
      retryable: e.detail.retryable,
    };
    if (e.detail.status !== undefined) out.status = e.detail.status;
    if (e.detail.providerType !== undefined) out.providerType = e.detail.providerType;
    if (e.detail.requestId !== undefined) out.requestId = e.detail.requestId;
    return { type: 'error', error: out };
  }

  async function chat(req: IncomingMessage, res: ServerResponse, started: number): Promise<void> {
    const body = await readJson(req, policy.maxBodyBytes);
    if (!body.ok) return send(res, body.status, { error: { code: 'bad_request', message: body.reason } });
    const parsed = parseChatBody(body.value, limits);
    if (!parsed.ok) return send(res, 400, { error: { code: 'invalid_request', message: parsed.reason } });
    const { requestId, provider: providerId, request } = parsed.value;
    const provider = deps.providers[providerId];
    if (!provider) return send(res, 404, { error: { code: 'unknown_provider', message: `provider "${providerId}" is not available` } });
    if (streams.has(requestId)) return send(res, 409, { error: { code: 'duplicate', message: 'requestId is already running' } });
    if (streams.size >= deps.config.server.maxConcurrentStreams) {
      return send(res, 429, { error: { code: 'busy', message: 'too many turns are running; wait for one to finish' } });
    }

    const ac = new AbortController();
    streams.set(requestId, ac);
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let count = 0;
    let finalStatus = 'ok';
    try {
      for await (const ev of provider.stream({ ...request, signal: ac.signal })) {
        count += 1;
        if (ev.type === 'error') finalStatus = ev.error.code;
        res.write(formatSse(ev.type, eventPayload(ev)));
        if (ac.signal.aborted) break;
      }
    } catch (e) {
      finalStatus = 'server_error';
      deps.logger.error(`chat ${requestId} failed: ${e instanceof Error ? e.name : 'error'}`);
      if (!res.writableEnded) res.write(formatSse('error', { type: 'error', error: { code: 'unknown', message: 'the backend could not complete the turn', retryable: false } }));
    } finally {
      streams.delete(requestId);
      res.off('close', onClose);
      if (!res.writableEnded) {
        res.write(formatSse('end', { requestId, status: ac.signal.aborted ? 'cancelled' : finalStatus, events: count }));
        res.end();
      }
      deps.logger.info(`POST /api/chat/stream ${requestId} provider=${providerId} model=${request.model} status=${ac.signal.aborted ? 'cancelled' : finalStatus} events=${count} ms=${Date.now() - started}`);
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      return send(res, 204);
    }

    const connector = deps.connector;
    if (connector && path === '/mcp') {
      // A browser always names its page in a POST, so a request with an Origin comes from a page and not from the user's assistant.
      if (req.headers.origin !== undefined) return send(res, 403, { error: { code: 'forbidden', message: 'not from a web page' } });
      if (method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return send(res, 405);
      }
      const body = await readJson(req, policy.maxBodyBytes);
      if (!body.ok) return send(res, body.status, { error: { code: 'bad_request', message: body.reason } });
      const answer = await connector.mcp(body.value);
      return send(res, answer.status, answer.body);
    }
    if (connector && path.startsWith('/api/connector/')) {
      // Only the app may stand in for the app.
      if (req.headers.origin === undefined) return send(res, 403, { error: { code: 'forbidden', message: 'only the app may connect here' } });
      if (method === 'GET' && path === '/api/connector/stream') return connector.attach(res);
      if (method === 'POST' && path === '/api/connector/answer') {
        const body = await readJson(req, policy.maxBodyBytes);
        if (!body.ok) return send(res, body.status, { error: { code: 'bad_request', message: body.reason } });
        return connector.answer(body.value) ? send(res, 204) : send(res, 404, { error: { code: 'not_found', message: 'nobody waits for this answer' } });
      }
    }

    if (method === 'GET' && path === '/api/health') {
      return send(res, 200, {
        status: 'ok',
        llama: deps.llama.status(),
        keys: { anthropic: await sourceOf('anthropic'), openai: await sourceOf('openai') },
      });
    }
    if (method === 'GET' && path === '/api/providers') {
      return send(res, 200, { providers: await providerList() });
    }
    const modelsMatch = /^\/api\/providers\/([a-z]+)\/models$/.exec(path);
    if (method === 'GET' && modelsMatch) {
      const id = modelsMatch[1] as string;
      const p = PROVIDERS.includes(id as ProviderId) ? deps.providers[id as ProviderId] : undefined;
      if (!p) return send(res, 404, { error: { code: 'unknown_provider', message: 'unknown provider' } });
      try {
        return send(res, 200, { models: await p.getModels() });
      } catch (e) {
        const msg = e instanceof LLMError ? e.message : 'could not list models';
        return send(res, 502, { error: { code: e instanceof LLMError ? e.code : 'unknown', message: redact(msg, secrets()).slice(0, 500) } });
      }
    }
    if (method === 'GET' && path === '/api/llama/status') {
      return send(res, 200, llamaView(deps.llama.status()));
    }
    if (method === 'POST' && (path === '/api/llama/start' || path === '/api/llama/stop')) {
      // Both control routes need a JSON body (send {}). A cross-site form post cannot set that content type.
      if (path === '/api/llama/stop') {
        const body = await readJson(req, SMALL_BODY);
        if (!body.ok) return send(res, body.status, { error: { code: 'bad_request', message: body.reason } });
        const st = await deps.llama.stop();
        return send(res, 200, llamaView(st));
      }
      const body = await readJson(req, SMALL_BODY);
      if (!body.ok) return send(res, body.status, { error: { code: 'bad_request', message: body.reason } });
      const modelId = (body.value as { modelId?: unknown } | null)?.modelId;
      if (typeof modelId !== 'string' || !MODEL_ID.test(modelId) || !deps.config.llama.models.some((m) => m.id === modelId)) {
        return send(res, 400, { error: { code: 'unknown_model', message: 'modelId must be one of the configured local models' } });
      }
      const st = await deps.llama.start(modelId);
      if (st.status === 'failed') {
        return send(res, 200, { ...llamaView(st), error: { code: 'start_failed', message: llamaFailureText(st.reason) } });
      }
      return send(res, 200, llamaView(st));
    }
    if (method === 'POST' && path === '/api/chat/stream') {
      return chat(req, res, Date.now());
    }
    const cancel = /^\/api\/chat\/cancel\/([A-Za-z0-9_-]{8,64})$/.exec(path);
    if (method === 'POST' && cancel) {
      const ac = streams.get(cancel[1] as string);
      if (!ac) return send(res, 404, { error: { code: 'not_found', message: 'no running turn with that id' } });
      ac.abort();
      return send(res, 204);
    }
    return send(res, 404, { error: { code: 'not_found', message: 'no such route' } });
  }

  return {
    async handle(req, res) {
      const started = Date.now();
      if (!guard(req, res, policy)) return;
      try {
        await route(req, res);
      } catch (e) {
        deps.logger.error(`request failed: ${e instanceof Error ? e.name : 'error'}`);
        send(res, 500, { error: { code: 'internal', message: 'internal error' } });
      }
      deps.logger.info(`${req.method ?? 'GET'} ${(req.url ?? '/').split('?')[0]} ${res.statusCode} ms=${Date.now() - started}`);
    },
    activeStreams: () => streams.size,
    cancelAll() {
      for (const ac of streams.values()) ac.abort();
      deps.connector?.close();
    },
  };
}
