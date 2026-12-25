import { describe, expect, it } from 'vitest';
import type { LLMModel } from '@cad/ai';
import type { AssistantClient, StreamOptions, TurnBody } from '../client/assistant-client';
import { AssistantError } from '../client/errors';
import type { TurnEnd, TurnFrame } from '../protocol/events';
import type { Health, LlamaView, ProviderInfo } from '../protocol/responses';
import { SYSTEM_PROMPT } from '../domain/config';
import { createConversationStore, type ConversationStoreApi } from './conversation-store';
import { includedCompanies, sentToCompanies, shareView } from '../domain/sharing';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

const gemma: LLMModel = {
  id: 'qwen4-35b',
  displayName: 'Qwen',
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
    expect(s.model).toBe('qwen4-35b');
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
    expect(client.calls).toContain('start:qwen4-35b');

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
    expect(body).toMatchObject({ provider: 'llamacpp', model: 'qwen4-35b', system: SYSTEM_PROMPT, thinking: 'off' });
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
      'The reply reached its length limit and was cut off.',
      'This model asked for a tool it does not have. Nothing was run.',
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
    expect(store.getState().model).toBe('qwen4-35b');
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

  it('does not contact a cloud provider when it is chosen, only when the user asks for its models', async () => {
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
    expect(client.calls).not.toContain('models:anthropic');
    expect(store.getState().model).toBe('');
    await store.getState().loadModels('anthropic');
    expect(client.calls).toContain('models:anthropic');
    expect(store.getState().model).toBe('claude-x');
  });

  it('does not list cloud models on a refresh while a cloud provider is selected', async () => {
    const client = fakeClient({
      providers: [
        { id: 'llamacpp', displayName: 'Local', available: true },
        { id: 'anthropic', displayName: 'Anthropic', available: true },
      ],
    });
    const store = makeStore(client);
    await store.getState().chooseModel('anthropic');
    await store.getState().refresh();
    await store.getState().refresh();
    expect(client.calls.filter((c) => c === 'models:anthropic')).toEqual([]);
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
    expect(store.getState().attachmentNotice).toBe('notes.txt is not a PNG, JPEG, WebP or GIF image, or a PDF.');
    await store.getState().addImages([{ name: 'huge.png', size: 9 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(0) }]);
    expect(store.getState().attachmentNotice).toContain('huge.png is 9.0 MB');
    expect(store.getState().pendingImages).toEqual([]);
  });

  const pdf = (count: number, name = 'sheet.pdf') => {
    const drawn: string[] = [];
    let closed = 0;
    return {
      file: { name, size: 100, type: 'application/pdf', arrayBuffer: async () => new ArrayBuffer(8) },
      drawn,
      closed: () => closed,
      openPdf: async () => ({ count, picture: async (page: number, side: number) => (drawn.push(`${page}@${side}`), { bytes: PNG.slice(), type: 'image/png' as const }), close: () => void closed++ }),
    };
  };

  it('attaches a short PDF at once, one picture for each page', async () => {
    const client = fakeClient();
    const doc = pdf(2);
    const store = createConversationStore({ client, openPdf: doc.openPdf });
    await readyLocal(store, client);
    await store.getState().addImages([doc.file]);
    expect(store.getState().pendingImages.map((i) => i.name)).toEqual(['sheet.pdf, page 1', 'sheet.pdf, page 2']);
    expect(doc.drawn).toEqual(['1@2000', '2@2000']);
    expect(store.getState().pdf).toBeUndefined();
    expect(doc.closed()).toBe(1);
  });

  it('lets the person choose from a long PDF, and says why one cannot be read', async () => {
    const client = fakeClient();
    const doc = pdf(12, 'motor.pdf');
    const store = createConversationStore({ client, openPdf: doc.openPdf });
    await readyLocal(store, client);
    await store.getState().addImages([png(), doc.file]);
    expect(store.getState().pdf).toMatchObject({ name: 'motor.pdf', pages: 12 });
    expect(store.getState().imageRoom()).toBe(3);
    expect(await store.getState().pdfPreview(7)).toMatch(/^data:image\/png;base64,/);
    await store.getState().attachPdfPages([7, 9]);
    expect(store.getState().pendingImages.map((i) => i.name)).toEqual(['part.png', 'motor.pdf, page 7', 'motor.pdf, page 9']);
    expect(store.getState().pdf).toBeUndefined();
    expect(doc.closed()).toBe(1);

    const locked = createConversationStore({ client, openPdf: async () => Promise.reject(new Error('is locked with a password')) });
    await readyLocal(locked, client);
    await locked.getState().addImages([doc.file]);
    expect(locked.getState().attachmentNotice).toBe('motor.pdf is locked with a password.');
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

// ---- Sharing with cloud companies, images for text-only models, dropped connections and renders ----

const READY_PROVIDERS: ProviderInfo[] = [
  { id: 'llamacpp', displayName: 'Local', available: true },
  { id: 'anthropic', displayName: 'Anthropic', available: true },
  { id: 'openai', displayName: 'OpenAI', available: true },
];

const png = (name = 'part.png') => ({ name, size: PNG.length, arrayBuffer: async () => PNG.slice().buffer });

/** The text of every message in one request body, as one string, for "does this text leave the Mac" checks. */
function sentText(body: TurnBody): string {
  return JSON.stringify(body.messages);
}

/** Sends one message and waits for the reply to finish. */
async function say(store: ConversationStoreApi, text: string): Promise<void> {
  store.getState().setDraft(text);
  await store.getState().send();
}

/** A client whose cloud model list is loaded, the way the panel does it when the user asks. */
async function withCloud(provider: 'anthropic' | 'openai', client: ReturnType<typeof fakeClient>, store: ConversationStoreApi): Promise<void> {
  client.setProviders(READY_PROVIDERS);
  await store.getState().refresh();
  await store.getState().chooseModel(provider);
  await store.getState().loadModels(provider);
}

describe('sharing: a cloud request carries only what was written for it, or explicitly included', () => {
  it('starts a fresh context when switching from this Mac to a cloud company, and marks the earlier messages as not shared', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    await say(store, 'local secret question');
    await flush();
    await withCloud('anthropic', client, store);
    await say(store, 'anthropic question');
    const body = client.bodies[client.bodies.length - 1]!;
    expect(body.provider).toBe('anthropic');
    expect(sentText(body)).not.toContain('local secret question');
    expect(sentText(body)).toContain('anthropic question');
    // The earlier message stays on screen and is still in the store, marked as not shared.
    const earlier = store.getState().messages.find((m) => m.text === 'local secret question');
    expect(earlier?.origin).toBe('llamacpp');
    expect(earlier?.sharedWith).toBeUndefined();
  });

  it('does not send anthropic messages to openai, and does not send them after a switch back and forth', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    await say(store, 'anthropic only');
    await flush();
    await store.getState().chooseModel('openai');
    await store.getState().loadModels('openai');
    await say(store, 'openai question');
    expect(sentText(client.bodies[client.bodies.length - 1]!)).not.toContain('anthropic only');
    await store.getState().chooseModel('anthropic');
    await store.getState().loadModels('anthropic');
    await say(store, 'back to anthropic');
    const body = client.bodies[client.bodies.length - 1]!;
    expect(sentText(body)).toContain('anthropic only');
    expect(sentText(body)).not.toContain('openai question');
  });

  it('includes earlier messages only after includeEarlier, and only for the company that was chosen', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    await say(store, 'earlier local note');
    await flush();
    await withCloud('openai', client, store);
    await say(store, 'before inclusion');
    expect(sentText(client.bodies[client.bodies.length - 1]!)).not.toContain('earlier local note');
    store.getState().includeEarlier();
    await say(store, 'after inclusion');
    const body = client.bodies[client.bodies.length - 1]!;
    expect(body.provider).toBe('openai');
    expect(sentText(body)).toContain('earlier local note');
    // Included for OpenAI only: switching to Anthropic does not carry it.
    await store.getState().chooseModel('anthropic');
    await store.getState().loadModels('anthropic');
    await say(store, 'to anthropic');
    expect(sentText(client.bodies[client.bodies.length - 1]!)).not.toContain('earlier local note');
  });

  it('retries after a switch without sending another company\'s earlier messages', async () => {
    let failNext = true;
    const client = fakeClient({
      providers: READY_PROVIDERS,
      stream: async (body, o) => {
        if (failNext) {
          failNext = false;
          o.onFrame({ type: 'error', error: { code: 'upstream', message: 'upstream failed', retryable: true } } as TurnFrame);
          return { type: 'end', requestId: body.requestId, status: 'error', events: 1 } as TurnEnd;
        }
        o.onFrame({ type: 'text_delta', index: 0, text: 'ok' });
        o.onFrame({ type: 'finish', reason: 'stop' });
        return { type: 'end', requestId: body.requestId, status: 'ok', events: 2 };
      },
    });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    await say(store, 'anthropic asked');
    await flush();
    expect(store.getState().messages.some((m) => m.status === 'failed')).toBe(true);
    await store.getState().chooseModel('openai');
    await store.getState().loadModels('openai');
    // The retry does not send it: the message was written for Anthropic, and the reply says why.
    await store.getState().retry();
    expect(client.bodies).toHaveLength(1);
    expect(store.getState().messages.find((m) => m.role === 'assistant' && m.status === 'failed')?.error?.message).toMatch(/written for another company/);
    // Once the user includes the earlier messages for OpenAI, the retry carries them to OpenAI, and only to OpenAI.
    store.getState().includeEarlier();
    await store.getState().retry();
    const retried = client.bodies[client.bodies.length - 1]!;
    expect(client.bodies).toHaveLength(2);
    expect(retried.provider).toBe('openai');
    expect(sentText(retried)).toContain('anthropic asked');
  });

  it('a local request may carry the earlier cloud messages, because nothing leaves this Mac', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    await say(store, 'cloud note');
    await flush();
    await store.getState().chooseModel('llamacpp');
    await readyLocal(store, client);
    await say(store, 'local follow up');
    expect(sentText(client.bodies[client.bodies.length - 1]!)).toContain('cloud note');
  });

  it('refuses to change the provider while a reply is in flight, so a request cannot change company half way', async () => {
    let release: () => void = () => undefined;
    const client = fakeClient({
      providers: READY_PROVIDERS,
      stream: async (body, o) => {
        await new Promise<void>((r) => (release = r));
        o.onFrame({ type: 'finish', reason: 'stop' });
        return { type: 'end', requestId: body.requestId, status: 'ok', events: 1 };
      },
    });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    store.getState().setDraft('long one');
    const sending = store.getState().send();
    await flush();
    await store.getState().chooseModel('openai');
    expect(store.getState().provider).toBe('anthropic');
    expect(store.getState().notice).toMatch(/Wait for the reply/);
    release();
    await sending;
  });
});

describe('images for a model that cannot read them', () => {
  it('leaves earlier images out of the request for a text-only model, and says so in the transcript', async () => {
    const client = fakeClient({ providers: [{ id: 'llamacpp', displayName: 'Local', available: true }] });
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([png('one.png')]);
    store.getState().setDraft('what is in this?');
    await store.getState().send();
    await flush();
    store.getState().setDraft('and now?');
    await store.getState().chooseModel('llamacpp', 'qwen3.5-4b');
    await store.getState().stopLocal();
    await store.getState().startLocal();
    await store.getState().send();
    const body = client.bodies[client.bodies.length - 1]!;
    expect(JSON.stringify(body.messages)).not.toContain('"type":"image"');
    expect(sentText(body)).toContain('what is in this?');
    const reply = store.getState().messages[store.getState().messages.length - 1]!;
    expect(reply.notices.join(' ')).toMatch(/1 earlier image was not sent, because this model cannot read images/);
  });

  it('keeps earlier images for a model that reads them', async () => {
    const client = fakeClient({ providers: [{ id: 'llamacpp', displayName: 'Local', available: true }] });
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([png('keep.png')]);
    await say(store, 'with an image');
    await flush();
    await say(store, 'follow up');
    expect(JSON.stringify(client.bodies[client.bodies.length - 1]!.messages)).toContain('"type":"image"');
  });
});

describe('a dropped connection checks the backend', () => {
  it('shows the backend as down when the connection drops and the backend no longer answers', async () => {
    const client = fakeClient({
      providers: READY_PROVIDERS,
      stream: async () => {
        throw new AssistantError({ kind: 'dropped', message: 'The reply stopped arriving.' });
      },
    });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    client.setBackend(false);
    await say(store, 'hello');
    await flush();
    expect(store.getState().backend.phase).toBe('down');
  });

  it('stays up when the connection drops but the backend still answers', async () => {
    const client = fakeClient({
      providers: READY_PROVIDERS,
      stream: async () => {
        throw new AssistantError({ kind: 'dropped', message: 'The reply stopped arriving.' });
      },
    });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    await say(store, 'hello');
    await flush();
    expect(store.getState().backend.phase).toBe('up');
    expect(client.calls).toContain('health');
  });
});

describe('rendering: unchanged messages keep their identity while a reply streams', () => {
  it('changes only the streaming message object, so the other rows do not re-render', async () => {
    const client = fakeClient({ providers: [{ id: 'llamacpp', displayName: 'Local', available: true }] });
    const store = makeStore(client);
    await readyLocal(store, client);
    await say(store, 'first');
    await flush();
    const before = store.getState().messages;
    await say(store, 'second');
    await flush();
    const after = store.getState().messages;
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });
});

// ---- Unsent drafts, the share count, the standing line, unknown image support and one snapshot per send ----


describe('an unsent draft follows the provider it was written under (ADR-010)', () => {
  it('asks before a draft typed on this Mac goes to a cloud company, and sends nothing until the user confirms', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('typed on this Mac');
    await withCloud('anthropic', client, store);
    const before = client.bodies.length;
    await store.getState().send();
    expect(client.bodies.length).toBe(before);
    expect(store.getState().confirm).toMatchObject({ provider: 'anthropic', textFrom: 'llamacpp', images: 0 });
    expect(store.getState().draft).toBe('typed on this Mac');
    await store.getState().confirmSend();
    const body = client.bodies[client.bodies.length - 1]!;
    expect(client.bodies.length).toBe(before + 1);
    expect(body.provider).toBe('anthropic');
    expect(sentText(body)).toContain('typed on this Mac');
    expect(store.getState().confirm).toBeUndefined();
  });

  it('asks before an image attached on this Mac goes to a cloud company; cancel keeps the draft, and images can be removed one by one', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([png('one.png'), png('two.png')]);
    await withCloud('anthropic', client, store);
    const before = client.bodies.length;
    await store.getState().send();
    expect(client.bodies.length).toBe(before);
    expect(store.getState().confirm).toMatchObject({ provider: 'anthropic', images: 2, imageFrom: ['llamacpp'] });
    store.getState().cancelConfirm();
    expect(store.getState().confirm).toBeUndefined();
    expect(store.getState().pendingImages).toHaveLength(2);
    expect(client.bodies.length).toBe(before);
    store.getState().removeImage(store.getState().pendingImages[0]!.id);
    await store.getState().send();
    expect(client.bodies.length).toBe(before);
    expect(store.getState().confirm).toMatchObject({ images: 1 });
    await store.getState().confirmSend();
    expect(client.bodies.length).toBe(before + 1);
    expect(client.bodies[client.bodies.length - 1]!.messages).toBeDefined();
  });

  it('asks when a draft written for one cloud company is sent to another', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    store.getState().setDraft('written for anthropic');
    await store.getState().chooseModel('openai');
    await store.getState().loadModels('openai');
    const before = client.bodies.length;
    await store.getState().send();
    expect(client.bodies.length).toBe(before);
    expect(store.getState().confirm).toMatchObject({ provider: 'openai', textFrom: 'anthropic' });
  });

  it('switching back to the original provider clears the need to ask', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    store.getState().setDraft('stays with anthropic');
    await store.getState().chooseModel('openai');
    await store.getState().loadModels('openai');
    await store.getState().chooseModel('anthropic');
    await store.getState().loadModels('anthropic');
    const before = client.bodies.length;
    await store.getState().send();
    expect(store.getState().confirm).toBeUndefined();
    expect(client.bodies.length).toBe(before + 1);
  });

  it('text edited after a switch keeps its origin, unless the box was emptied first', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('a');
    await withCloud('anthropic', client, store);
    store.getState().setDraft('a more');
    await store.getState().send();
    expect(store.getState().confirm).toMatchObject({ textFrom: 'llamacpp' });
    store.getState().cancelConfirm();
    store.getState().setDraft('');
    store.getState().setDraft('fresh text');
    const before = client.bodies.length;
    await store.getState().send();
    expect(store.getState().confirm).toBeUndefined();
    expect(client.bodies.length).toBe(before + 1);
  });

  it('the send button and Enter take the same guard, so repeated sends never skip the question', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    store.getState().setDraft('held');
    await withCloud('anthropic', client, store);
    const before = client.bodies.length;
    await Promise.all([store.getState().send(), store.getState().send()]);
    expect(client.bodies.length).toBe(before);
    expect(store.getState().confirm).toBeDefined();
  });

  it('a provider change while the send is being checked sends nothing and says so', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await withCloud('anthropic', client, store);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const originalHealth = client.health.bind(client);
    client.health = async () => {
      await gate;
      return originalHealth();
    };
    store.setState({ backend: { phase: 'down' } });
    store.getState().setDraft('sent while the model changes');
    const sending = store.getState().send();
    await store.getState().chooseModel('openai', 'openai-a');
    release();
    await sending;
    expect(client.bodies.filter((b) => b.messages.length > 0)).toHaveLength(0);
    expect(store.getState().provider).toBe('openai');
    expect(store.getState().notice).toMatch(/model changed/);
    expect(store.getState().draft).toBe('sent while the model changes');
  });
});

describe('the share count is the request, and the standing line says what is included', () => {
  it('counts exactly what the request would carry, skipping a failed reply, and matches the body after inclusion', async () => {
    let fail = true;
    const client = fakeClient({
      providers: READY_PROVIDERS,
      stream: async (body, o) => {
        if (fail) {
          fail = false;
          o.onFrame({ type: 'error', error: { code: 'upstream', message: 'x', retryable: true } } as TurnFrame);
          return { type: 'end', requestId: body.requestId, status: 'error', events: 1 } as TurnEnd;
        }
        o.onFrame({ type: 'text_delta', index: 0, text: 'ok' });
        o.onFrame({ type: 'finish', reason: 'stop' });
        return { type: 'end', requestId: body.requestId, status: 'ok', events: 2 };
      },
    });
    const store = makeStore(client);
    await readyLocal(store, client);
    await store.getState().addImages([png('one.png')]);
    await say(store, 'one');
    await flush();
    await say(store, 'two');
    await flush();
    await withCloud('anthropic', client, store);
    const held = shareView('anthropic', store.getState().messages, true);
    // "one" and "two" are sent; the failed reply to "one" is not. The reply to "two" is.
    expect(held.held).toEqual({ messages: 3, images: 1 });
    expect(held.included).toEqual({ messages: 0, images: 0 });
    store.getState().includeEarlier();
    const afterInclude = shareView('anthropic', store.getState().messages, true);
    expect(afterInclude.included).toEqual(held.held);
    await say(store, 'after inclusion');
    const body = client.bodies[client.bodies.length - 1]!;
    expect(JSON.stringify(body.messages)).toContain('"type":"image"');
    expect(JSON.stringify(body.messages)).toContain('one');
    expect(JSON.stringify(body.messages)).not.toContain('"text":"ok"}],"role":"assistant"');
  });

  it('stopping the inclusion takes the earlier messages out of what the company receives', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    await say(store, 'earlier local');
    await flush();
    await withCloud('anthropic', client, store);
    store.getState().includeEarlier();
    await say(store, 'with inclusion');
    expect(sentText(client.bodies[client.bodies.length - 1]!)).toContain('earlier local');
    store.getState().stopIncluding();
    expect(shareView('anthropic', store.getState().messages, true).included.messages).toBe(0);
    await say(store, 'without inclusion');
    expect(sentText(client.bodies[client.bodies.length - 1]!)).not.toContain('earlier local');
  });
});

describe('images for a cloud model whose image support is not known', () => {
  it('does not send an image to a cloud model until its model list says it can read images', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await store.getState().refresh();
    await store.getState().chooseModel('anthropic', 'claude-unlisted');
    await store.getState().addImages([png('p.png')]);
    store.getState().setDraft('describe this');
    const before = client.bodies.length;
    await store.getState().send();
    expect(client.bodies.length).toBe(before);
    expect(store.getState().notice).toMatch(/[Ii]mage support.*not known.*model list/);
  });
});

describe('sharing after the model changes back to this Mac (ADR-010)', () => {
  it('still says what was sent to a company, and stopping the inclusion works from this Mac', async () => {
    const client = fakeClient({ providers: READY_PROVIDERS });
    const store = makeStore(client);
    await readyLocal(store, client);
    await say(store, 'earlier local');
    await flush();
    await withCloud('anthropic', client, store);
    await say(store, 'cloud question');
    await flush();
    // The cloud question was written for Anthropic, so it counts as sent to it. The local message did not go anywhere.
    expect(sentToCompanies(store.getState().messages).anthropic).toEqual({ messages: 1, images: 0 });
    expect(sentToCompanies(store.getState().messages).openai).toBeUndefined();

    await store.getState().chooseModel('llamacpp', 'gemma');
    expect(store.getState().provider).toBe('llamacpp');
    expect(sentToCompanies(store.getState().messages).anthropic).toEqual({ messages: 1, images: 0 });

    await withCloud('anthropic', client, store);
    store.getState().includeEarlier();
    await store.getState().chooseModel('llamacpp', 'gemma');
    expect(includedCompanies(store.getState().messages)).toEqual(['anthropic']);

    store.getState().stopIncluding();
    expect(includedCompanies(store.getState().messages)).toEqual([]);
    // Stopping changes what future messages carry. What was already sent to the company is still counted as sent.
    expect(sentToCompanies(store.getState().messages).anthropic).toEqual({ messages: 1, images: 0 });
    await withCloud('anthropic', client, store);
    expect(shareView('anthropic', store.getState().messages, true).included.messages).toBe(0);
  });
});
