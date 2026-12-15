import { describe, expect, it } from 'vitest';
import type { LLMModel } from '@cad/ai';
import type { AssistantClient, StreamOptions, TurnBody } from '../client/assistant-client';
import { AssistantError } from '../client/errors';
import type { TurnEnd, TurnFrame } from '../protocol/events';
import type { Health, LlamaView, ProviderInfo } from '../protocol/responses';
import { SYSTEM_PROMPT } from '../domain/config';
import { createConversationStore, type ConversationStoreApi } from './conversation-store';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

const gemma: LLMModel = {
  id: 'gemma-4-e4b',
  displayName: 'Gemma',
  capabilitySource: 'config',
  capabilities: { imageInput: true } as LLMModel['capabilities'],
};
const qwen: LLMModel = { ...gemma, id: 'qwen3.5-4b', capabilities: { imageInput: false } as LLMModel['capabilities'] };

const STOPPED: LlamaView = { state: { status: 'stopped' }, models: [] };

const HEALTH: Health = { status: 'ok', llama: { status: 'stopped' }, keys: { anthropic: 'none', openai: 'none' } };
const PROVIDERS: ProviderInfo[] = [
  { id: 'llamacpp', displayName: 'Local', available: false, reason: 'local model is stopped' },
  { id: 'anthropic', displayName: 'Anthropic', available: false, reason: 'no API key' },
  { id: 'openai', displayName: 'OpenAI', available: false, reason: 'no API key' },
];

type StreamScript = (body: TurnBody, o: StreamOptions) => Promise<TurnEnd>;

interface FakeOptions {
  backendUp?: boolean;
  local?: LlamaView;
  providers?: ProviderInfo[];
  stream?: StreamScript;
}

/** A client that answers from memory. Every call is recorded, so a test can prove that nothing else was contacted. */
function fakeClient(opts: FakeOptions = {}) {
  const calls: string[] = [];
  const bodies: TurnBody[] = [];
  const cancels: string[] = [];
  let up = opts.backendUp ?? true;
  let local = opts.local ?? STOPPED;
  let providers = opts.providers ?? PROVIDERS;
  const down = () => new AssistantError({ kind: 'unreachable', message: 'The assistant backend is not answering.' });
  const stream: StreamScript =
    opts.stream ??
    (async (body, o) => {
      o.onFrame({ type: 'start', model: body.model });
      o.onFrame({ type: 'text_delta', index: 0, text: 'Hello' });
      o.onFrame({ type: 'text_delta', index: 0, text: ' there' });
      o.onFrame({ type: 'finish', reason: 'stop' });
      return { type: 'end', requestId: body.requestId, status: 'ok', events: 4 };
    });

  const client: AssistantClient & { calls: string[]; bodies: TurnBody[]; cancels: string[]; setBackend(up: boolean): void; setLocal(v: LlamaView): void; setProviders(p: ProviderInfo[]): void } = {
    baseUrl: 'http://127.0.0.1:5174',
    calls,
    bodies,
    cancels,
    setBackend(v) {
      up = v;
    },
    setLocal(v) {
      local = v;
    },
    setProviders(p) {
      providers = p;
    },
    async health() {
      calls.push('health');
      if (!up) throw down();
      return HEALTH;
    },
    async providers() {
      calls.push('providers');
      if (!up) throw down();
      return providers;
    },
    async models(provider) {
      calls.push(`models:${provider}`);
      if (!up) throw down();
      return provider === 'llamacpp' ? [gemma, qwen] : [{ ...gemma, id: 'claude-x' }];
    },
    async localStatus() {
      calls.push('localStatus');
      if (!up) throw down();
      return local;
    },
    async startLocalModel(modelId) {
      calls.push(`start:${modelId}`);
      local = { state: { status: 'ready', modelId, port: 8181 }, models: [] };
      return local;
    },
    async stopLocalModel() {
      calls.push('stop');
      local = STOPPED;
      return local;
    },
    streamTurn(body, o) {
      calls.push('stream');
      bodies.push(body);
      return stream(body, o);
    },
    async cancelTurn(requestId) {
      cancels.push(requestId);
      return true;
    },
  };
  return client;
}

let counter = 0;
function makeStore(client: ReturnType<typeof fakeClient>): ConversationStoreApi {
  return createConversationStore({
    client,
    pollMs: 1,
    newId: () => `id${++counter}`,
    newRequestId: () => `req-${String(++counter).padStart(8, '0')}`,
  });
}

/** Brings the local model up, as the user would from the panel. */
async function readyLocal(store: ConversationStoreApi, client: ReturnType<typeof fakeClient>): Promise<void> {
  client.setBackend(true);
  client.setLocal(STOPPED);
  await store.getState().refresh();
  await store.getState().startLocal();
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('conversation store: start-up', () => {
  it('checks the backend and reads its state without starting a model or contacting a provider', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    expect(store.getState().backend.phase).toBe('checking');
    await store.getState().refresh();
    const s = store.getState();
    expect(s.backend.phase).toBe('up');
    expect(s.provider).toBe('llamacpp');
    expect(s.model).toBe('gemma-4-e4b');
    expect(s.providers).toHaveLength(3);
    expect(client.calls).toEqual(['health', 'providers', 'localStatus', 'models:llamacpp']);
    expect(client.calls.some((c) => c.startsWith('start') || c === 'stream')).toBe(false);
  });

  it('reports a backend that is not running, and refuses to send', async () => {
    const client = fakeClient({ backendUp: false });
    const store = makeStore(client);
    await store.getState().refresh();
    expect(store.getState().backend).toEqual({ phase: 'down', message: 'The assistant backend is not answering.' });
    store.getState().setDraft('hi');
    await store.getState().send();
    expect(store.getState().notice).toBe('The assistant backend is not running.');
    expect(store.getState().messages).toEqual([]);
    expect(client.calls).not.toContain('stream');
  });

  it('refuses to send while the local model is stopped, and says how to start it', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await store.getState().refresh();
    store.getState().setDraft('hi');
    await store.getState().send();
    expect(store.getState().notice).toBe('The local model is not running. Start it first.');
    expect(client.calls).not.toContain('stream');
    expect(client.calls.some((c) => c.startsWith('start'))).toBe(false);
  });
});

describe('conversation store: a turn', () => {
  it('starts the model on request, then streams a reply into one assistant message', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    expect(client.calls).toContain('start:gemma-4-e4b');

    store.getState().setDraft('  What is a fillet?  ');
    await store.getState().send();
    const s = store.getState();
    expect(s.messages.map((m) => [m.role, m.text, m.status])).toEqual([
      ['user', 'What is a fillet?', 'complete'],
      ['assistant', 'Hello there', 'complete'],
    ]);
    expect(s.draft).toBe('');
    expect(s.turn).toBeUndefined();
    expect(s.announcement).toBe('Reply ready.');

    const body = client.bodies[0];
    expect(body?.requestId).toMatch(REQUEST_ID);
    expect(body).toMatchObject({ provider: 'llamacpp', model: 'gemma-4-e4b', system: SYSTEM_PROMPT, thinking: 'off' });
    expect(body?.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'What is a fillet?' }] }]);
    expect(JSON.stringify(body)).not.toMatch(/api[_-]?key|authorization/i);
    expect(body).not.toHaveProperty('tools');
  });

  it('keeps the earlier turns and sends them with the next message', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('one');
    await store.getState().send();
    store.getState().setDraft('two');
    await store.getState().send();
    expect(client.bodies[1]?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('will not start a second turn while one is running, and ignores an empty draft', async () => {
    let release: (() => void) | undefined;
    const client = fakeClient({
      stream: async (body, o) => {
        o.onFrame({ type: 'start', model: body.model });
        await new Promise<void>((r) => (release = r));
        return { type: 'end', requestId: body.requestId, status: 'ok', events: 1 };
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('first');
    const running = store.getState().send();
    await flush();
    store.getState().setDraft('second');
    await store.getState().send();
    expect(client.bodies).toHaveLength(1);
    release?.();
    await running;
    store.getState().setDraft('   ');
    await store.getState().send();
    expect(client.bodies).toHaveLength(1);
  });

  it('records the model notices and a requested tool without running anything', async () => {
    const client = fakeClient({
      stream: async (body, o) => {
        o.onFrame({ type: 'start', model: body.model });
        o.onFrame({ type: 'notice', code: 'ignored_field', message: 'temperature is ignored' });
        o.onFrame({ type: 'tool_call_start', index: 0, callId: 'c1', name: 'modify_parameter' });
        o.onFrame({ type: 'tool_call_end', index: 0, callId: 'c1', args: { ok: true, input: {} } } as TurnFrame);
        o.onFrame({ type: 'text_delta', index: 0, text: 'Done?' });
        o.onFrame({ type: 'finish', reason: 'length' });
        return { type: 'end', requestId: body.requestId, status: 'ok', events: 6 };
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('change it');
    await store.getState().send();
    const reply = store.getState().messages[1];
    expect(reply?.notices).toEqual([
      'temperature is ignored',
      'The model asked to use a tool. Tools are not connected in this version, so nothing was run.',
      'The reply reached its length limit and was cut off.',
    ]);
    expect(reply?.text).toBe('Done?');
  });

  it('marks a failed reply as failed, keeps its words, and retries it without the failed text in the request', async () => {
    let attempt = 0;
    const client = fakeClient({
      stream: async (body, o) => {
        attempt++;
        if (attempt === 1) {
          o.onFrame({ type: 'start', model: body.model });
          o.onFrame({ type: 'text_delta', index: 0, text: 'partial' });
          o.onFrame({ type: 'error', error: { code: 'rate_limited', message: 'Too many requests', retryable: true, status: 429 } });
          return { type: 'end', requestId: body.requestId, status: 'rate_limited', events: 3 };
        }
        o.onFrame({ type: 'start', model: body.model });
        o.onFrame({ type: 'text_delta', index: 0, text: 'fine now' });
        o.onFrame({ type: 'finish', reason: 'stop' });
        return { type: 'end', requestId: body.requestId, status: 'ok', events: 3 };
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('question');
    await store.getState().send();
    const failed = store.getState().messages[1];
    expect(failed).toMatchObject({ status: 'failed', text: 'partial', error: { message: 'Too many requests', retryable: true, code: 'rate_limited' } });
    expect(store.getState().announcement).toBe('Reply failed.');

    await store.getState().retry();
    const s = store.getState();
    expect(s.messages.map((m) => [m.role, m.text, m.status])).toEqual([
      ['user', 'question', 'complete'],
      ['assistant', 'fine now', 'complete'],
    ]);
    expect(client.bodies[1]?.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'question' }] }]);
  });

  it('reports a connection that drops mid-reply as a retryable failure', async () => {
    const client = fakeClient({
      stream: async (body, o) => {
        o.onFrame({ type: 'start', model: body.model });
        throw new AssistantError({ kind: 'dropped', message: 'The connection to the backend ended before the reply finished.' });
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('hi');
    await store.getState().send();
    expect(store.getState().messages[1]).toMatchObject({ status: 'failed', error: { retryable: true } });
    expect(store.getState().backend.phase).toBe('up');
  });

  it('marks the backend down when a reply cannot reach it, so the panel can say how to start it', async () => {
    const client = fakeClient({
      stream: async () => {
        throw new AssistantError({ kind: 'unreachable', message: 'The assistant backend is not answering at x.' });
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('hi');
    await store.getState().send();
    expect(store.getState().backend).toEqual({ phase: 'down', message: 'The assistant backend is not answering at x.' });
    expect(store.getState().messages[1]?.status).toBe('failed');
  });

  it('treats a server-side cancel as a stopped reply, and keeps what arrived', async () => {
    const client = fakeClient({
      stream: async (body, o) => {
        o.onFrame({ type: 'start', model: body.model });
        o.onFrame({ type: 'text_delta', index: 0, text: 'half' });
        return { type: 'end', requestId: body.requestId, status: 'cancelled', events: 2 };
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('hi');
    await store.getState().send();
    expect(store.getState().messages[1]).toMatchObject({ status: 'stopped', text: 'half' });
  });
});

describe('conversation store: stop and clear', () => {
  it('stops a running reply, keeps the words so far, and asks the backend to cancel', async () => {
    const client = fakeClient({
      stream: (body, o) =>
        new Promise<TurnEnd>((_, reject) => {
          o.onFrame({ type: 'start', model: body.model });
          o.onFrame({ type: 'text_delta', index: 0, text: 'so far' });
          o.signal.addEventListener('abort', () => reject(new AssistantError({ kind: 'aborted', message: 'Stopped.', retryable: false })));
        }),
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('long answer please');
    const running = store.getState().send();
    await flush();
    expect(store.getState().turn?.phase).toBe('streaming');
    store.getState().stop();
    await running;
    const s = store.getState();
    expect(s.messages[1]).toMatchObject({ status: 'stopped', text: 'so far' });
    expect(s.turn).toBeUndefined();
    expect(s.announcement).toBe('Reply stopped.');
    expect(client.cancels).toEqual([client.bodies[0]?.requestId ?? client.cancels[0]]);
  });

  it('clears the conversation, aborts a running reply, and ignores what arrives afterwards', async () => {
    let late: ((f: TurnFrame) => void) | undefined;
    const client = fakeClient({
      stream: (body, o) =>
        new Promise<TurnEnd>((_, reject) => {
          late = o.onFrame;
          o.onFrame({ type: 'start', model: body.model });
          o.signal.addEventListener('abort', () => reject(new AssistantError({ kind: 'aborted', message: 'Stopped.', retryable: false })));
        }),
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('hi');
    const running = store.getState().send();
    await flush();
    store.getState().clear();
    late?.({ type: 'text_delta', index: 0, text: 'ghost' });
    await running;
    expect(store.getState().messages).toEqual([]);
    expect(store.getState().turn).toBeUndefined();
  });

  it('clears drafts and attachments only when asked, and keeps the model choice', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('kept draft');
    store.getState().clear();
    expect(store.getState().draft).toBe('kept draft');
    expect(store.getState().model).toBe('gemma-4-e4b');
  });
});

describe('conversation store: models and providers', () => {
  it('shows a cloud provider without a key and does not ask the provider for models', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await store.getState().refresh();
    await store.getState().chooseModel('anthropic');
    expect(client.calls).not.toContain('models:anthropic');
    expect(store.getState().provider).toBe('anthropic');
    store.getState().setDraft('hi');
    await store.getState().send();
    expect(store.getState().notice).toBe('Anthropic has no API key on the backend.');
    expect(client.calls).not.toContain('stream');
  });

  it('loads a cloud model list only after the user picks that provider, and then picks its first model', async () => {
    const client = fakeClient({
      providers: [
        { id: 'llamacpp', displayName: 'Local', available: true },
        { id: 'anthropic', displayName: 'Anthropic', available: true },
        { id: 'openai', displayName: 'OpenAI', available: false, reason: 'no API key' },
      ],
    });
    const store = makeStore(client);
    await store.getState().refresh();
    expect(client.calls).not.toContain('models:anthropic');
    await store.getState().chooseModel('anthropic');
    expect(client.calls).toContain('models:anthropic');
    expect(store.getState().model).toBe('claude-x');
  });

  it('refuses images for a model that cannot read them', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().chooseModel('llamacpp', 'qwen3.5-4b');
    await store.getState().addImages([{ name: 'a.png', size: PNG.length, arrayBuffer: async () => PNG.slice().buffer }]);
    expect(store.getState().pendingImages).toEqual([]);
    expect(store.getState().attachmentNotice).toContain('cannot read images');
  });
});

describe('conversation store: attachments', () => {
  const png = (name = 'part.png') => ({ name, size: PNG.length, arrayBuffer: async () => PNG.slice().buffer });

  it('attaches a valid image and sends it as a base64 part with the text', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([png()]);
    expect(store.getState().pendingImages).toHaveLength(1);
    store.getState().setDraft('what is this?');
    await store.getState().send();
    const first = client.bodies[0]?.messages[0];
    expect(first?.content[0]).toEqual({ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: Buffer.from(PNG).toString('base64') } });
    expect(first?.content[1]).toEqual({ type: 'text', text: 'what is this?' });
    expect(store.getState().pendingImages).toEqual([]);
  });

  it('refuses a file that is not an image, and an image over the size limit, with a reason', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([{ name: 'notes.txt', size: 5, arrayBuffer: async () => new TextEncoder().encode('hello').buffer }]);
    expect(store.getState().attachmentNotice).toBe('notes.txt is not a PNG, JPEG, WebP or GIF image.');
    await store.getState().addImages([{ name: 'huge.png', size: 9 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(0) }]);
    expect(store.getState().attachmentNotice).toContain('huge.png is 9.0 MB');
    expect(store.getState().pendingImages).toEqual([]);
  });

  it('allows at most four images on one message', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([png('1.png'), png('2.png'), png('3.png'), png('4.png'), png('5.png')]);
    expect(store.getState().pendingImages).toHaveLength(4);
    expect(store.getState().attachmentNotice).toContain('up to 4 images');
    store.getState().removeImage(store.getState().pendingImages[0]?.id ?? '');
    expect(store.getState().pendingImages).toHaveLength(3);
  });
});

describe('conversation store: starting the local model', () => {
  it('shows loading while the start is pending, then the ready state', async () => {
    let finish: (() => void) | undefined;
    const client = fakeClient();
    client.startLocalModel = async (modelId) => {
      client.calls.push(`start:${modelId}`);
      await new Promise<void>((r) => (finish = r));
      return { state: { status: 'ready', modelId, port: 8181 }, models: [] };
    };
    const store = makeStore(client);
    await store.getState().refresh();
    const starting = store.getState().startLocal();
    expect(store.getState().local?.state.status).toBe('starting');
    finish?.();
    await starting;
    expect(store.getState().local?.state.status).toBe('ready');
  });

  it('shows the reason when the model will not start, and reads the real state back', async () => {
    const client = fakeClient();
    client.startLocalModel = async (modelId) => {
      client.calls.push(`start:${modelId}`);
      return { state: { status: 'failed', modelId, reason: 'binary missing' }, models: [], error: { code: 'start_failed', message: 'binary missing' } };
    };
    const store = makeStore(client);
    await store.getState().refresh();
    await store.getState().startLocal();
    expect(store.getState().notice).toBe('binary missing');
    expect(store.getState().local?.state.status).toBe('failed');
  });

  it('stops the model and reports the stopped state', async () => {
    const client = fakeClient();
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().stopLocal();
    expect(client.calls).toContain('stop');
    expect(store.getState().local?.state.status).toBe('stopped');
  });
});
