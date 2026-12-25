import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { createServer as netServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeProvider, LLMError, textTurn, toolTurn, type LLMProvider, type LLMStreamEvent } from '@cad/ai';
import { createApp, type App } from '../src/app.js';
import { createLogger } from '../src/logger.js';
import { LlamaManager } from '../src/llama/manager.js';
import { fakeKeys, testConfig } from './helpers.js';

const KEY = 'sk-ant-app-test-KEY-98765';

interface Harness {
  port: number;
  app: App;
  logs: string[];
  server: Server;
  keys: ReturnType<typeof fakeKeys>;
  dir: string;
  close(): Promise<void>;
}

const harnesses: Harness[] = [];

async function freePort(): Promise<number> {
  return new Promise((resolveP, reject) => {
    const s = netServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolveP(port));
    });
  });
}

async function start(opts: {
  provider?: LLMProvider;
  server?: { maxBodyBytes?: number; maxConcurrentStreams?: number };
  keys?: Record<string, string>;
} = {}): Promise<Harness> {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'cad-app-test-'));
  // The binary path is deliberately absent: no test in this file may start a real model.
  const config = testConfig({
    server: { port, ...(opts.server ?? {}) },
    llama: { binary: join(dir, "no-such-llama-server") },
  });
  const keys = fakeKeys(opts.keys ?? { anthropic: KEY });
  const logs: string[] = [];
  const logger = createLogger((l) => logs.push(l), () => keys.knownSecrets());
  const llama = new LlamaManager({ config: config.llama, pidFile: join(dir, 'llama.pid') });
  const provider = opts.provider ?? new FakeProvider([textTurn('hello')]);
  const app = createApp({ config, keys, providers: { anthropic: provider, llamacpp: undefined }, llama, logger });
  const server: Server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  const h: Harness = {
    port,
    app,
    logs,
    server,
    keys,
    dir,
    close: () =>
      new Promise<void>((r) => {
        app.cancelAll();
        llama.dispose();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    rmSync(h.dir, { recursive: true, force: true });
  }
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
}

function call(
  port: number,
  opts: { method?: string; path: string; headers?: Record<string, string>; body?: string; host?: string },
): Promise<Reply> {
  return new Promise((resolveP, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: opts.method ?? 'GET',
        path: opts.path,
        headers: { ...(opts.host ? { host: opts.host } : {}), ...(opts.headers ?? {}) },
      },
      (res: IncomingMessage) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolveP({ status: res.statusCode ?? 0, headers: res.headers as Reply['headers'], text: Buffer.concat(chunks).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const JSON_HDR = { 'content-type': 'application/json' };
const chatBody = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    requestId: 'req-0001-abcdef',
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'width?' }] }],
    ...over,
  });

interface Sse {
  event: string;
  data: Record<string, unknown>;
}
function parseSseText(text: string): Sse[] {
  return text
    .split('\n\n')
    .filter((b) => b.trim() !== '')
    .map((block) => {
      const ev = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
      const data = /^data: (.*)$/m.exec(block)?.[1] ?? '{}';
      return { event: ev, data: JSON.parse(data) as Record<string, unknown> };
    });
}

// A provider whose turn never ends until its signal aborts.
class HangingProvider implements LLMProvider {
  readonly id = 'fake' as const;
  signalsSeen: AbortSignal[] = [];
  async getCapabilities() {
    return (new FakeProvider([])).getCapabilities('x');
  }
  async getModels() {
    return [];
  }
  async generate(): Promise<never> {
    throw new Error('not used');
  }
  async *stream(req: { signal?: AbortSignal }): AsyncGenerator<LLMStreamEvent> {
    if (req.signal) this.signalsSeen.push(req.signal);
    yield { type: 'start', model: 'hang' };
    await new Promise<void>((r) => req.signal?.addEventListener('abort', () => r(), { once: true }));
    yield { type: 'error', error: new LLMError('cancelled', 'cancelled', { provider: 'fake', retryable: false }) };
  }
}

describe('guard: host, origin and CORS', () => {
  it('rejects a DNS-rebinding Host header', async () => {
    const h = await start();
    const r = await call(h.port, { path: '/api/health', host: `evil.example:${h.port}` });
    expect(r.status).toBe(403);
  });

  it('rejects a Host header with the wrong port', async () => {
    const h = await start();
    const r = await call(h.port, { path: '/api/health', host: '127.0.0.1:9' });
    expect(r.status).toBe(403);
  });

  it('accepts localhost as a Host', async () => {
    const h = await start();
    const r = await call(h.port, { path: '/api/health', host: `localhost:${h.port}` });
    expect(r.status).toBe(200);
  });

  it('rejects an Origin that is not on the allow list, including the null origin', async () => {
    const h = await start();
    expect((await call(h.port, { path: '/api/health', headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(h.port, { path: '/api/health', headers: { origin: 'null' } })).status).toBe(403);
  });

  it('echoes an allowed Origin for CORS and answers preflight', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'OPTIONS', path: '/api/chat/stream', headers: { origin: 'http://localhost:5173' } });
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(String(r.headers['access-control-allow-methods'])).toContain('POST');
    const g = await call(h.port, { path: '/api/health', headers: { origin: 'http://localhost:5173' } });
    expect(g.status).toBe(200);
  });
});

describe('body handling', () => {
  it('requires a JSON content type', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: { 'content-type': 'text/plain' }, body: chatBody() });
    expect(r.status).toBe(415);
  });

  it('rejects a body over the limit with 413', async () => {
    const h = await start({ server: { maxBodyBytes: 2048 } });
    const big = chatBody({ system: 'x'.repeat(4000) });
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: big });
    expect(r.status).toBe(413);
  });

  it('rejects invalid JSON with 400', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: '{"requestId":' });
    expect(r.status).toBe(400);
  });

  it('refuses a provider URL or key smuggled in the body, and unknown fields', async () => {
    const h = await start();
    for (const extra of [{ baseUrl: 'https://evil.example' }, { apiKey: 'sk-x' }, { signal: 1 }]) {
      const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody(extra) });
      expect(r.status).toBe(400);
      expect(r.text).toContain('unknown field');
    }
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody({ provider: 'https://evil.example' }) });
    expect(r.status).toBe(400);
  });
});

describe('chat stream', () => {
  it('streams the provider events as SSE and ends with a status event', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody() });
    expect(r.status).toBe(200);
    expect(String(r.headers['content-type'])).toContain('text/event-stream');
    const evs = parseSseText(r.text);
    expect(evs.map((e) => e.event)).toEqual(['start', 'text_delta', 'finish', 'end']);
    expect(evs[1]?.data).toMatchObject({ type: 'text_delta', text: 'hello' });
    expect(evs.at(-1)?.data).toMatchObject({ requestId: 'req-0001-abcdef', status: 'ok' });
  });

  it('carries tool calls through to the browser', async () => {
    const provider = new FakeProvider([toolTurn([{ callId: 'c1', name: 'set_width', args: '{"width":3}' }])]);
    const h = await start({ provider });
    const body = chatBody({
      tools: [{ name: 'set_width', description: 'set', inputSchema: { type: 'object', properties: { width: { type: 'number' } } } }],
    });
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body });
    const tc = parseSseText(r.text).filter((e) => e.event === 'tool_call_end');
    expect(tc).toHaveLength(1);
    expect(tc[0]?.data).toMatchObject({ callId: 'c1', args: { ok: true, input: { width: 3 } } });
  });

  it('refuses a duplicate requestId while the first is running', async () => {
    const provider = new HangingProvider();
    const h = await start({ provider });
    const first = call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody() });
    await waitFor(() => h.app.activeStreams() === 1);
    const second = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody() });
    expect(second.status).toBe(409);
    await call(h.port, { method: 'POST', path: '/api/chat/cancel/req-0001-abcdef' });
    await first;
  });

  it('limits concurrent turns', async () => {
    const h = await start({ provider: new HangingProvider(), server: { maxConcurrentStreams: 1 } });
    const first = call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody() });
    await waitFor(() => h.app.activeStreams() === 1);
    const second = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody({ requestId: 'req-0002-abcdef' }) });
    expect(second.status).toBe(429);
    await call(h.port, { method: 'POST', path: '/api/chat/cancel/req-0001-abcdef' });
    await first;
  });

  it('cancels a running turn through the cancel route and reports cancelled', async () => {
    const provider = new HangingProvider();
    const h = await start({ provider });
    const first = call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody() });
    await waitFor(() => h.app.activeStreams() === 1);
    const c = await call(h.port, { method: 'POST', path: '/api/chat/cancel/req-0001-abcdef' });
    expect(c.status).toBe(204);
    const r = await first;
    expect(parseSseText(r.text).at(-1)?.data).toMatchObject({ status: 'cancelled' });
    expect(provider.signalsSeen[0]?.aborted).toBe(true);
  });

  it('aborts the provider when the client disconnects', async () => {
    const provider = new HangingProvider();
    const h = await start({ provider });
    await new Promise<void>((resolveP) => {
      const req = httpRequest({ host: '127.0.0.1', port: h.port, method: 'POST', path: '/api/chat/stream', headers: JSON_HDR }, () => undefined);
      req.on('error', () => undefined);
      req.end(chatBody());
      void waitFor(() => h.app.activeStreams() === 1).then(() => {
        req.destroy();
        resolveP();
      });
    });
    await waitFor(() => h.app.activeStreams() === 0);
    expect(provider.signalsSeen[0]?.aborted).toBe(true);
  });

  it('returns 404 when cancelling a turn that is not running', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'POST', path: '/api/chat/cancel/req-9999-abcdef' });
    expect(r.status).toBe(404);
  });
});

describe('keys never leave the backend', () => {
  it('health reports where a key came from, never its value', async () => {
    const h = await start();
    const r = await call(h.port, { path: '/api/health' });
    expect(JSON.parse(r.text)).toMatchObject({ status: 'ok', keys: { anthropic: 'env', openai: 'none' } });
    expect(r.text).not.toContain(KEY);
  });

  it('a provider error that contains the key reaches the browser scrubbed, and the logs stay clean', async () => {
    const provider = new FakeProvider([
      {
        events: [
          { type: 'start', model: 'm' },
          { type: 'error', error: new LLMError('auth', `bad key ${KEY}`, { provider: 'anthropic', retryable: false }) },
        ],
      },
    ]);
    const h = await start({ provider });
    await call(h.port, { path: '/api/health' }); // the key is looked up, so the store knows it
    const r = await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: JSON_HDR, body: chatBody() });
    expect(r.text).not.toContain(KEY);
    expect(r.text).toContain('[redacted]');
    for (const line of h.logs) expect(line).not.toContain(KEY);
  });

  it('the request log line carries no body or headers', async () => {
    const h = await start();
    await call(h.port, { method: 'POST', path: '/api/chat/stream', headers: { ...JSON_HDR, authorization: `Bearer ${KEY}` }, body: chatBody() });
    const joined = h.logs.join('\n');
    expect(joined).toContain('POST /api/chat/stream');
    expect(joined).not.toContain(KEY);
    expect(joined).not.toContain('width?');
  });
});

describe('providers and local model routes', () => {
  it('lists providers with availability', async () => {
    const h = await start();
    const r = await call(h.port, { path: '/api/providers' });
    const list = (JSON.parse(r.text) as { providers: Array<{ id: string; available: boolean }> }).providers;
    expect(list.find((p) => p.id === 'anthropic')?.available).toBe(true);
    expect(list.find((p) => p.id === 'llamacpp')?.available).toBe(false);
  });

  it('lists models for a provider and 404s for an unknown provider', async () => {
    const h = await start();
    expect((await call(h.port, { path: '/api/providers/anthropic/models' })).status).toBe(200);
    expect((await call(h.port, { path: '/api/providers/nope/models' })).status).toBe(404);
  });

  it('rejects an unknown local model id before doing anything', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'POST', path: '/api/llama/start', headers: JSON_HDR, body: JSON.stringify({ modelId: '../../etc' }) });
    expect(r.status).toBe(400);
  });

  it('reports a start failure as a state with the reason, not a crash', async () => {
    const h = await start();
    const r = await call(h.port, { method: 'POST', path: '/api/llama/start', headers: JSON_HDR, body: JSON.stringify({ modelId: 'gemma-4-e4b' }) });
    expect(r.status).toBe(200);
    const body = JSON.parse(r.text) as { state: { status: string; reason?: string }; error?: { message: string } };
    expect(body.state.status).toBe('failed');
    expect(body.error?.message).toContain('llama-server not found');
  });

  it('stop returns a stopped state and status lists the configured models with capabilities', async () => {
    const h = await start();
    const s = await call(h.port, { method: 'POST', path: '/api/llama/stop', headers: JSON_HDR, body: '{}' });
    expect(JSON.parse(s.text)).toMatchObject({ state: { status: 'stopped' } });
    const st = await call(h.port, { path: '/api/llama/status' });
    const body = JSON.parse(st.text) as { models: Array<{ id: string; capabilities: { imageInput: boolean }; hasVision: boolean; imageInputNote?: string }> };
    expect(body.models.map((m) => m.id)).toEqual(['qwen4-35b', 'qwen4-35b-4bit', 'gemma-4-e4b', 'qwen3.5-9b', 'qwen3.5-4b']);
    expect(body.models[0]?.capabilities.imageInput).toBe(true);
    // hasVision and capabilities.imageInput must agree for every model.
    for (const m of body.models) expect(m.hasVision).toBe(m.capabilities.imageInput);
    // Qwen3.5 9B was tested with a drawing. The 4B has a projector file installed too, but was not: it is off and labelled as such.
    expect(body.models[3]).toMatchObject({ hasVision: true });
    expect(body.models[4]).toMatchObject({ hasVision: false, imageInputNote: 'not tested' });
    expect(body.models[0]?.imageInputNote).toBeUndefined();
  });

  it('unknown routes return 404', async () => {
    const h = await start();
    expect((await call(h.port, { path: '/api/nope' })).status).toBe(404);
  });
});

async function waitFor(pred: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}
