import { describe, expect, it } from 'vitest';
import type { TurnFrame } from '../protocol/events';
import { AssistantError } from './errors';
import { createAssistantClient, type TurnBody } from './assistant-client';

const BASE = 'http://127.0.0.1:5174';
const REQUEST_ID = 'req-abc12345';

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  signal: AbortSignal | undefined;
}

type Responder = (rec: Recorded) => Response | Promise<Response>;

/** A fetch that answers from a script and records every call. An unscripted call fails the test loudly. */
function fakeFetch(...responders: Responder[]) {
  const calls: Recorded[] = [];
  const queue = [...responders];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const rec: Recorded = { url, method: init?.method ?? 'GET', headers, body: init?.body as string | undefined, signal: init?.signal ?? undefined };
    calls.push(rec);
    const next = queue.shift();
    if (!next) throw new Error(`unexpected call to ${url}`);
    return next(rec);
  }) as unknown as typeof fetch;
  return { fetch: fn, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** An SSE response delivered in pieces of `size` bytes, so frames are split across reads. */
function sse(text: string, size = 7): Response {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

/** An SSE response that sends `head` and then stays open until the request is aborted. */
function stalled(head: string, signal: AbortSignal | undefined): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(head));
      const onAbort = () => c.error(new DOMException('The operation was aborted.', 'AbortError'));
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const BODY: TurnBody = {
  requestId: REQUEST_ID,
  provider: 'llamacpp',
  model: 'gemma-4-e4b',
  system: 'be brief',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
  maxOutputTokens: 1024,
  thinking: 'off',
};

async function collect(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
}

describe('AssistantClient calls', () => {
  it('reads health, providers, models and the local status', async () => {
    const f = fakeFetch(
      () => json({ status: 'ok', llama: { status: 'stopped' }, keys: { anthropic: 'none', openai: 'env' } }),
      () => json({ providers: [{ id: 'llamacpp', displayName: 'Local', available: false, reason: 'local model is stopped' }] }),
      () => json({ models: [{ id: 'gemma-4-e4b', capabilitySource: 'config', capabilities: { imageInput: true } }] }),
      () =>
        json({
          state: { status: 'stopped' },
          models: [{ id: 'gemma-4-e4b', displayName: 'Gemma', capabilities: { imageInput: true }, hasVision: true }],
        }),
    );
    const c = createAssistantClient({ baseUrl: BASE, fetch: f.fetch });
    expect((await c.health()).keys).toEqual({ anthropic: 'none', openai: 'env' });
    expect((await c.providers())[0]).toMatchObject({ id: 'llamacpp', available: false, reason: 'local model is stopped' });
    expect((await c.models('llamacpp'))[0]?.id).toBe('gemma-4-e4b');
    expect((await c.localStatus()).models[0]?.hasVision).toBe(true);
    expect(f.calls.map((x) => `${x.method} ${x.url}`)).toEqual([
      `GET ${BASE}/api/health`,
      `GET ${BASE}/api/providers`,
      `GET ${BASE}/api/providers/llamacpp/models`,
      `GET ${BASE}/api/llama/status`,
    ]);
    // No call carries credentials or a key, and cache is never reused.
    for (const c of f.calls) expect(Object.keys(c.headers).some((h) => /key|auth/i.test(h))).toBe(false);
  });

  it('posts the start and stop requests with the model id as JSON', async () => {
    const f = fakeFetch(
      () => json({ state: { status: 'ready', modelId: 'gemma-4-e4b', port: 8181 }, models: [] }),
      () => json({ state: { status: 'stopped' }, models: [] }),
    );
    const c = createAssistantClient({ baseUrl: BASE, fetch: f.fetch });
    expect((await c.startLocalModel('gemma-4-e4b')).state).toEqual({ status: 'ready', modelId: 'gemma-4-e4b', port: 8181 });
    expect((await c.stopLocalModel()).state).toEqual({ status: 'stopped' });
    expect(f.calls[0]?.body).toBe('{"modelId":"gemma-4-e4b"}');
    expect(f.calls[0]?.headers['content-type']).toBe('application/json');
    expect(f.calls[1]?.body).toBe('{}');
  });

  it('turns a refused start into a view with the scrubbed reason', async () => {
    const f = fakeFetch(() =>
      json({ state: { status: 'failed', modelId: 'gemma-4-e4b', reason: 'binary missing' }, models: [], error: { code: 'start_failed', message: 'binary missing' } }),
    );
    const view = await createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).startLocalModel('gemma-4-e4b');
    expect(view.state).toMatchObject({ status: 'failed', reason: 'binary missing' });
    expect(view.error).toEqual({ code: 'start_failed', message: 'binary missing' });
  });

  it('reports a backend that is not running as "unreachable", with the start command', async () => {
    const f = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const err = await collect(createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).health());
    expect(err).toBeInstanceOf(AssistantError);
    expect((err as AssistantError).kind).toBe('unreachable');
    expect((err as AssistantError).retryable).toBe(true);
    expect((err as AssistantError).message).toContain('npm run dev:ai');
  });

  it('turns an error status into an http error with the backend code', async () => {
    const f = fakeFetch(() => json({ error: { code: 'busy', message: 'too many turns are running; wait for one to finish' } }, 429));
    const err = (await collect(createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).providers())) as AssistantError;
    expect(err.kind).toBe('http');
    expect(err.status).toBe(429);
    expect(err.code).toBe('busy');
    expect(err.retryable).toBe(true);
    expect(err.message).toContain('too many turns');
  });

  it('shortens a long backend message and keeps the status for a non-JSON error body', async () => {
    const long = 'x'.repeat(2000);
    const f = fakeFetch(
      () => json({ error: { code: 'invalid_request', message: long } }, 400),
      () => new Response('<html>oops</html>', { status: 500 }),
    );
    const c = createAssistantClient({ baseUrl: BASE, fetch: f.fetch });
    const a = (await collect(c.providers())) as AssistantError;
    expect(a.message.length).toBeLessThan(400);
    const b = (await collect(c.providers())) as AssistantError;
    expect(b.kind).toBe('http');
    expect(b.status).toBe(500);
  });

  it('rejects a body that is not JSON as a protocol error', async () => {
    const f = fakeFetch(() => new Response('not json', { status: 200 }));
    const err = (await collect(createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).health())) as AssistantError;
    expect(err.kind).toBe('protocol');
  });

  it('times out a call that never answers', async () => {
    const f = fakeFetch((rec) => new Promise<Response>((_, reject) => rec.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))));
    const err = (await collect(createAssistantClient({ baseUrl: BASE, fetch: f.fetch, defaultTimeoutMs: 20 }).health())) as AssistantError;
    expect(err.kind).toBe('timeout');
  });

  it('stops a call when the caller aborts it', async () => {
    const ac = new AbortController();
    const f = fakeFetch((rec) => new Promise<Response>((_, reject) => rec.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))));
    const p = createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).health({ signal: ac.signal });
    ac.abort();
    const err = (await collect(p)) as AssistantError;
    expect(err.kind).toBe('aborted');
  });

  it('reports a cancel as true only when the backend accepts it, and never throws', async () => {
    const f = fakeFetch(
      () => new Response(null, { status: 204 }),
      () => {
        throw new TypeError('offline');
      },
    );
    const c = createAssistantClient({ baseUrl: BASE, fetch: f.fetch });
    expect(await c.cancelTurn(REQUEST_ID)).toBe(true);
    expect(await c.cancelTurn(REQUEST_ID)).toBe(false);
    expect(f.calls[0]?.url).toBe(`${BASE}/api/chat/cancel/${REQUEST_ID}`);
  });
});

describe('AssistantClient.streamTurn', () => {
  const REPLY =
    frame('start', { type: 'start', model: 'gemma-4-e4b' }) +
    frame('text_delta', { type: 'text_delta', index: 0, text: 'Hel' }) +
    frame('notice', { type: 'notice', code: 'future', message: 'a newer backend said this' }) +
    frame('some_future_event', { hello: 'world' }) +
    frame('text_delta', { type: 'text_delta', index: 0, text: 'lo' }) +
    frame('finish', { type: 'finish', reason: 'stop' }) +
    frame('end', { requestId: REQUEST_ID, status: 'ok', events: 4 });

  function run(text: string, size: number, body = BODY) {
    const f = fakeFetch(() => sse(text, size));
    const frames: TurnFrame[] = [];
    const ac = new AbortController();
    const end = createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).streamTurn(body, {
      signal: ac.signal,
      onFrame: (fr) => frames.push(fr),
    });
    return { f, frames, end };
  }

  it('sends the turn as JSON and delivers frames in order, skipping events it does not know', async () => {
    const { f, frames, end } = run(REPLY, 5);
    const closing = await end;
    expect(closing).toEqual({ type: 'end', requestId: REQUEST_ID, status: 'ok', events: 4 });
    expect(frames.map((x) => x.type)).toEqual(['start', 'text_delta', 'notice', 'text_delta', 'finish', 'end']);
    expect(f.calls[0]?.url).toBe(`${BASE}/api/chat/stream`);
    expect(f.calls[0]?.method).toBe('POST');
    expect(f.calls[0]?.headers['accept']).toBe('text/event-stream');
    expect(JSON.parse(f.calls[0]?.body ?? '{}')).toEqual(BODY);
  });

  it('gives the same frames however the bytes are split', async () => {
    const whole = run(REPLY, REPLY.length);
    await whole.end;
    expect(whole.frames.length).toBe(6);
    for (const size of [1, 2, 3, 11]) {
      const r = run(REPLY, size);
      await r.end;
      expect(r.frames).toEqual(whole.frames);
    }
  });

  it('rejects when the stream ends before the closing event as "dropped"', async () => {
    const text = frame('start', { type: 'start', model: 'm' }) + frame('text_delta', { type: 'text_delta', index: 0, text: 'x' });
    const { end } = run(text, 4);
    const err = (await collect(end)) as AssistantError;
    expect(err.kind).toBe('dropped');
    expect(err.retryable).toBe(true);
  });

  it('rejects a malformed known event as "protocol" and stops reading', async () => {
    const text = frame('text_delta', { type: 'text_delta', index: 0 }) + frame('end', { requestId: REQUEST_ID, status: 'ok', events: 1 });
    const { end, frames } = run(text, 8);
    const err = (await collect(end)) as AssistantError;
    expect(err.kind).toBe('protocol');
    expect(frames).toEqual([]);
  });

  it('turns an HTTP error before the stream starts into an http error', async () => {
    const f = fakeFetch(() => json({ error: { code: 'unknown_provider', message: 'provider "fake" is not available' } }, 404));
    const err = (await collect(
      createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).streamTurn(BODY, { signal: new AbortController().signal, onFrame: () => undefined }),
    )) as AssistantError;
    expect(err.kind).toBe('http');
    expect(err.code).toBe('unknown_provider');
    expect(err.retryable).toBe(false);
  });

  it('rejects a reply that is not an event stream', async () => {
    const f = fakeFetch(() => json({ ok: true }));
    const err = (await collect(
      createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).streamTurn(BODY, { signal: new AbortController().signal, onFrame: () => undefined }),
    )) as AssistantError;
    expect(err.kind).toBe('protocol');
  });

  it('reports "unreachable" when the backend is not running', async () => {
    const f = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const err = (await collect(
      createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).streamTurn(BODY, { signal: new AbortController().signal, onFrame: () => undefined }),
    )) as AssistantError;
    expect(err.kind).toBe('unreachable');
  });

  it('aborts the request and the reader when the user stops, reporting "aborted"', async () => {
    let sawAbort = false;
    const f = fakeFetch((rec) => {
      rec.signal?.addEventListener('abort', () => (sawAbort = true));
      return stalled(frame('start', { type: 'start', model: 'm' }), rec.signal);
    });
    const ac = new AbortController();
    const frames: TurnFrame[] = [];
    const p = createAssistantClient({ baseUrl: BASE, fetch: f.fetch }).streamTurn(BODY, { signal: ac.signal, onFrame: (x) => frames.push(x) });
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    const err = (await collect(p)) as AssistantError;
    expect(err.kind).toBe('aborted');
    expect(sawAbort).toBe(true);
    expect(frames.map((x) => x.type)).toEqual(['start']);
  });

  it('times out when the backend goes silent between chunks', async () => {
    const f = fakeFetch((rec) => stalled(frame('start', { type: 'start', model: 'm' }), rec.signal));
    const p = createAssistantClient({ baseUrl: BASE, fetch: f.fetch, idleTimeoutMs: 25 }).streamTurn(BODY, {
      signal: new AbortController().signal,
      onFrame: () => undefined,
    });
    const err = (await collect(p)) as AssistantError;
    expect(err.kind).toBe('timeout');
  });

  it('keeps the timeout quiet while chunks keep arriving', async () => {
    const pieces = ['start', 'text_delta', 'text_delta', 'text_delta', 'end'];
    const f = fakeFetch(() => {
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(c) {
          for (const p of pieces) {
            await new Promise((r) => setTimeout(r, 15));
            c.enqueue(enc.encode(p === 'start' ? frame('start', { type: 'start', model: 'm' }) : p === 'end' ? frame('end', { requestId: REQUEST_ID, status: 'ok', events: 1 }) : frame(p, { type: p, index: 0, text: '.' })));
          }
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const end = await createAssistantClient({ baseUrl: BASE, fetch: f.fetch, idleTimeoutMs: 60 }).streamTurn(BODY, {
      signal: new AbortController().signal,
      onFrame: () => undefined,
    });
    expect(end.status).toBe('ok');
  });
});
