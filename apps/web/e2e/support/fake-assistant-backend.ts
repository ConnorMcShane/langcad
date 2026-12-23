// A stand-in for the local AI backend (apps/server) for browser tests. It speaks the same routes and the same SSE
// framing, runs on 127.0.0.1 on a free port, never reaches a model or a provider, and records every call so a test
// can prove what the page did and did not ask for. Scripts decide the reply for each test.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface RecordedCall {
  method: string;
  path: string;
  body: unknown;
}

export interface TurnContext {
  requestId: string;
  body: Record<string, unknown>;
  res: ServerResponse;
  /** Resolves when the page cancels this turn or its connection closes. */
  cancelled: Promise<void>;
  /** True once the turn was cancelled or the connection closed. */
  isStopped(): boolean;
  event(type: string, data: unknown): void;
  end(status: string): void;
}

export type TurnScript = (ctx: TurnContext) => Promise<void>;

type LocalState =
  | { status: 'stopped' }
  | { status: 'starting'; modelId: string }
  | { status: 'ready'; modelId: string; port: number }
  | { status: 'failed'; modelId: string; reason: string };

const MODELS = [
  { id: 'gemma-4-e4b', displayName: 'Gemma 4 E4B (local, recommended)', capabilities: caps(true), hasVision: true },
  { id: 'qwen3.5-4b', displayName: 'Qwen3.5 4B (local)', capabilities: caps(false), hasVision: false },
];

function caps(imageInput: boolean) {
  return {
    streaming: true,
    tools: true,
    parallelToolCalls: false,
    toolArgStreaming: true,
    toolChoice: { auto: true, required: true, named: true, none: true },
    structuredOutput: 'grammar',
    structuredOutputWithTools: false,
    imageInput,
    reasoningBlocks: false,
  };
}

export class FakeAssistantBackend {
  readonly calls: RecordedCall[] = [];
  /** Which cloud keys the fake pretends the backend has. Values are never used or sent. */
  keys: { anthropic: 'env' | 'none' | 'unavailable'; openai: 'env' | 'none' | 'unavailable' } = { anthropic: 'none', openai: 'none' };
  /** How long a model start takes, in ms. */
  startDelayMs = 150;
  /** When set, the next start fails with this reason. */
  startFailure: string | undefined;
  /** The reply script for the next and later turns. */
  turn: TurnScript = replyWith('Hello from the fake model.');
  private local: LocalState = { status: 'stopped' };
  private running = new Map<string, { cancel: () => void }>();
  private server: Server | undefined;
  port = 0;

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get localState(): LocalState {
    return this.local;
  }

  /** Starts listening. A given port is used when free, which lets a test bring a backend back on the same address. */
  static async start(port = 0): Promise<FakeAssistantBackend> {
    const fake = new FakeAssistantBackend();
    await new Promise<void>((resolve, reject) => {
      const server = createServer((req, res) => void fake.handle(req, res).catch(() => res.destroy()));
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
      fake.server = server;
    });
    const addr = fake.server?.address();
    fake.port = typeof addr === 'object' && addr ? addr.port : port;
    return fake;
  }

  async close(): Promise<void> {
    for (const r of this.running.values()) r.cancel();
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
      this.server.closeAllConnections?.();
    });
    this.server = undefined;
  }

  /** Calls recorded for one route, in order. */
  callsTo(path: string): RecordedCall[] {
    return this.calls.filter((c) => c.path === path);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const origin = req.headers.origin;
    if (typeof origin === 'string') {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    const raw = await readAll(req);
    let body: unknown = undefined;
    if (raw !== '') {
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        body = raw;
      }
    }
    this.calls.push({ method, path, body });

    if (method === 'GET' && path === '/api/health') {
      return json(res, 200, { status: 'ok', llama: this.local, keys: { ...this.keys } });
    }
    if (method === 'GET' && path === '/api/providers') {
      const ready = this.local.status === 'ready';
      return json(res, 200, {
        providers: [
          { id: 'anthropic', displayName: 'Anthropic', available: this.keys.anthropic === 'env', ...(this.keys.anthropic === 'env' ? {} : { reason: this.keys.anthropic === 'unavailable' ? 'Keychain locked or access denied' : 'no API key' }) },
          { id: 'openai', displayName: 'OpenAI', available: this.keys.openai === 'env', ...(this.keys.openai === 'env' ? {} : { reason: this.keys.openai === 'unavailable' ? 'Keychain locked or access denied' : 'no API key' }) },
          { id: 'llamacpp', displayName: 'Local model (llama.cpp)', available: ready, ...(ready ? {} : { reason: `local model is ${this.local.status}` }) },
        ],
      });
    }
    const models = /^\/api\/providers\/([a-z]+)\/models$/.exec(path);
    if (method === 'GET' && models) {
      const id = models[1];
      if (id === 'llamacpp') {
        return json(res, 200, {
          models: MODELS.map((m) => ({ id: m.id, displayName: m.displayName, capabilitySource: 'config', capabilities: m.capabilities })),
        });
      }
      if ((id === 'anthropic' && this.keys.anthropic === 'env') || (id === 'openai' && this.keys.openai === 'env')) {
        return json(res, 200, {
          models: [{ id: `${id}-model-a`, displayName: `${id} model A`, capabilitySource: 'provider-reported', capabilities: caps(true) }],
        });
      }
      return json(res, 502, { error: { code: 'auth', message: 'no key' } });
    }
    if (method === 'GET' && path === '/api/llama/status') {
      return json(res, 200, this.llamaView());
    }
    if (method === 'POST' && path === '/api/llama/start') {
      const modelId = (body as { modelId?: unknown } | null)?.modelId;
      if (typeof modelId !== 'string' || !MODELS.some((m) => m.id === modelId)) {
        return json(res, 400, { error: { code: 'unknown_model', message: 'modelId must be one of the configured local models' } });
      }
      this.local = { status: 'starting', modelId };
      await sleep(this.startDelayMs);
      if (this.startFailure) {
        const reason = this.startFailure;
        this.startFailure = undefined;
        this.local = { status: 'failed', modelId, reason };
        return json(res, 200, { ...this.llamaView(), error: { code: 'start_failed', message: reason } });
      }
      this.local = { status: 'ready', modelId, port: 8181 };
      return json(res, 200, this.llamaView());
    }
    if (method === 'POST' && path === '/api/llama/stop') {
      this.local = { status: 'stopped' };
      return json(res, 200, this.llamaView());
    }
    if (method === 'POST' && path === '/api/chat/stream') {
      return this.stream(res, body);
    }
    const cancel = /^\/api\/chat\/cancel\/([A-Za-z0-9_-]{8,64})$/.exec(path);
    if (method === 'POST' && cancel) {
      const run = this.running.get(cancel[1] ?? '');
      if (!run) return json(res, 404, { error: { code: 'not_found', message: 'no running turn with that id' } });
      run.cancel();
      res.statusCode = 204;
      res.end();
      return;
    }
    return json(res, 404, { error: { code: 'not_found', message: 'no such route' } });
  }

  private llamaView() {
    return { state: this.local, models: MODELS };
  }

  private async stream(res: ServerResponse, body: unknown): Promise<void> {
    const b = (body ?? {}) as Record<string, unknown>;
    const requestId = typeof b.requestId === 'string' ? b.requestId : 'missing-id';
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.flushHeaders();

    // The response's close event is the disconnect signal. The request's close fires once its body is read.
    let stopped = false;
    let wake: () => void = () => undefined;
    const cancelled = new Promise<void>((resolve) => (wake = resolve));
    const cancelFn = () => {
      stopped = true;
      wake();
    };
    const onClose = () => cancelFn();
    res.on('close', onClose);
    this.running.set(requestId, { cancel: cancelFn });

    const event = (type: string, data: unknown) => {
      if (!res.writableEnded && !res.destroyed) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    let ended = false;
    const end = (status: string) => {
      if (ended) return;
      ended = true;
      event('end', { requestId, status, events: 0 });
      if (!res.destroyed) res.end();
    };

    const ctx: TurnContext = { requestId, body: b, res, cancelled, isStopped: () => stopped || res.destroyed, event, end };
    try {
      if (b.provider === 'llamacpp' && this.local.status !== 'ready') {
        event('error', {
          type: 'error',
          error: { code: 'overloaded', message: 'the local model is not running. Start it from the model menu.', retryable: true },
        });
        end('overloaded');
      } else {
        await this.turn(ctx);
        if (!ended) end('ok');
      }
    } finally {
      this.running.delete(requestId);
      res.off('close', onClose);
      if (!ended && !res.writableEnded) end(stopped ? 'cancelled' : 'ok');
    }
  }
}

/** Streams text in three pieces with short gaps, so the page visibly streams it. Stops early when cancelled. */
async function streamText(ctx: TurnContext, text: string): Promise<void> {
  const piece = Math.max(1, Math.ceil(text.length / 3));
  for (let i = 0; i < text.length; i += piece) {
    await Promise.race([sleep(40), ctx.cancelled]);
    if (ctx.isStopped()) return;
    ctx.event('text_delta', { type: 'text_delta', index: 0, text: text.slice(i, i + piece) });
  }
  if (ctx.isStopped()) return;
  ctx.event('finish', { type: 'finish', reason: 'stop' });
}

/** A reply in three pieces with short gaps. */
export function replyWith(text: string): TurnScript {
  return async (ctx) => {
    ctx.event('start', { type: 'start', model: String(ctx.body.model ?? '') });
    await streamText(ctx, text);
  };
}

/** Answers each request with the next entry: a tool call, or words that end the reply. */
export function designTurns(turns: readonly ({ readonly tool: string; readonly input: unknown } | { readonly text: string })[]): TurnScript {
  let n = 0;
  return async (ctx) => {
    const turn = turns[Math.min(n++, turns.length - 1)]!;
    ctx.event('start', { type: 'start', model: String(ctx.body.model ?? '') });
    if ('text' in turn) return streamText(ctx, turn.text);
    ctx.event('tool_call_start', { type: 'tool_call_start', index: 0, callId: `call_${n}`, name: turn.tool });
    ctx.event('tool_call_end', { type: 'tool_call_end', index: 0, callId: `call_${n}`, args: { ok: true, input: turn.input } });
    ctx.event('finish', { type: 'finish', reason: 'tool_calls' });
  };
}

/** Writes a little text, then waits until the page stops it. */
export function slowReply(first: string): TurnScript {
  return async (ctx) => {
    ctx.event('start', { type: 'start', model: String(ctx.body.model ?? '') });
    ctx.event('text_delta', { type: 'text_delta', index: 0, text: first });
    await Promise.race([ctx.cancelled, sleep(20_000)]);
    if (ctx.isStopped()) ctx.end('cancelled');
  };
}

/** Fails with a typed error, then answers normally on the next turn. */
export function failOnce(code: string, message: string, retryable: boolean, then: TurnScript): TurnScript {
  let failed = false;
  return async (ctx) => {
    if (!failed) {
      failed = true;
      ctx.event('start', { type: 'start', model: String(ctx.body.model ?? '') });
      ctx.event('error', { type: 'error', error: { code, message, retryable, status: 429 } });
      ctx.end(code);
      return;
    }
    await then(ctx);
  };
}

/** Ends the stream without the closing event, as a dropped connection would. */
export function dropMidReply(): TurnScript {
  return async (ctx) => {
    ctx.event('start', { type: 'start', model: String(ctx.body.model ?? '') });
    ctx.event('text_delta', { type: 'text_delta', index: 0, text: 'cut' });
    ctx.res.destroy();
  };
}

/** Adds a notice and an event this page does not know, then answers. Both must be ignored safely. */
export function noticeThenReply(text: string): TurnScript {
  return async (ctx) => {
    ctx.event('start', { type: 'start', model: String(ctx.body.model ?? '') });
    ctx.event('notice', { type: 'notice', code: 'ignored_field', message: 'temperature is not supported by this model' });
    ctx.event('future_event', { whatever: true });
    await streamText(ctx, text);
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readAll(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
