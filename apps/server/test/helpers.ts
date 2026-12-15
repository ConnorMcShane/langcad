// Test helpers. Nothing here reaches the network or a model: fetch is scripted, keys are fake.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LLMStreamEvent } from '@cad/ai';
import { loadConfig, DEFAULT_CONFIG_PATH, type AiConfig } from '../src/config.js';
import type { KeyStore } from '../src/keys.js';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

export function fixture(rel: string): string {
  return readFileSync(join(FIXTURES, rel), 'utf8');
}

// Splits text into fixed-size byte chunks, so frames arrive split across reads.
export function chunked(text: string, size: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}

export function sseResponse(text: string, opts: { status?: number; chunk?: number } = {}): Response {
  const chunks = chunked(text, opts.chunk ?? 37);
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(ch);
      c.close();
    },
  });
  return new Response(body, { status: opts.status ?? 200, headers: { 'content-type': 'text/event-stream' } });
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

// A body that stays open until the request signal aborts, then errors the way fetch does.
export function hangingResponse(signal: AbortSignal | undefined, firstChunk?: string): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      if (firstChunk) c.enqueue(new TextEncoder().encode(firstChunk));
      const onAbort = () => c.error(new DOMException('The operation was aborted.', 'AbortError'));
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  rawBody: string | undefined;
  body: unknown;
  signal: AbortSignal | undefined;
}

export type Handler = (call: FetchCall) => Response | Promise<Response>;

// A fetch that serves handlers in order and records every call. An unexpected call throws, so a test
// that should make no network call fails loudly.
export function scriptedFetch(handlers: Handler[]): { fetch: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const queue = [...handlers];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h && !Array.isArray(h) && !(h instanceof Headers)) {
      for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = String(v);
    }
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    const call: FetchCall = {
      url,
      method: init?.method ?? 'GET',
      headers,
      rawBody,
      body: rawBody !== undefined ? safeParse(rawBody) : undefined,
      signal: init?.signal ?? undefined,
    };
    calls.push(call);
    const next = queue.shift();
    if (!next) throw new Error(`unexpected fetch to ${url}`);
    return next(call);
  }) as unknown as typeof fetch;
  return { fetch: fn, calls };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s) as unknown;
  } catch {
    return s;
  }
}

// Keys come from a map. The store remembers every value it returned, as the real one does.
export function fakeKeys(map: Partial<Record<'anthropic' | 'openai', string>>): KeyStore {
  const seen = new Set<string>();
  return {
    missingReason: () => 'absent',
    async status(provider) {
      const v = map[provider];
      if (!v) return 'none';
      seen.add(v);
      return 'env';
    },
    async lookup(provider) {
      const v = map[provider];
      if (!v) return undefined;
      seen.add(v);
      return { key: v, source: 'env' };
    },
    invalidate() {
      // Nothing cached in the fake.
    },
    knownSecrets: () => [...seen],
  };
}

export async function collectEvents(gen: AsyncIterable<LLMStreamEvent>): Promise<LLMStreamEvent[]> {
  const out: LLMStreamEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

// The shipped config, with optional overrides for one test.
export function testConfig(overrides: { server?: Partial<AiConfig['server']>; llama?: Partial<AiConfig['llama']> } = {}): AiConfig {
  const base = loadConfig(DEFAULT_CONFIG_PATH);
  return {
    ...base,
    server: { ...base.server, ...(overrides.server ?? {}) },
    llama: { ...base.llama, ...(overrides.llama ?? {}) },
  };
}

// The Anthropic adapter lists models once before a stream to learn capabilities. An empty list makes every
// model fall back to the conservative profile, so a stream test scripts this first.
export const anthropicModelsEmpty: Handler = () => jsonResponse({ data: [] });
