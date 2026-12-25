import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { BIND_HOST, ConfigError, DEFAULT_CONFIG_PATH, expandHome, loadConfig, parseConfig } from '../src/config.js';
import { createKeyStore, scrubbedEnv } from '../src/keys.js';
import { redact } from '../src/logger.js';
import { checkHost, checkOrigin } from '../src/security.js';
import { parseSse } from '../src/sse.js';

function base() {
  return JSON.parse(JSON.stringify(loadConfig(DEFAULT_CONFIG_PATH))) as Record<string, unknown>;
}

describe('config', () => {
  it('loads the shipped config with home paths expanded and the local models', () => {
    const cfg = loadConfig(DEFAULT_CONFIG_PATH);
    expect(cfg.llama.binary).toBe(`${homedir()}/models/llama.cpp/llama-server`);
    expect(cfg.llama.models.map((m) => m.id)).toEqual(['qwen4-35b', 'qwen4-35b-4bit', 'gemma-4-e4b', 'qwen3.5-9b', 'qwen3.5-4b']);
    expect(cfg.llama.models[0]?.dir).toBe(`${homedir()}/models/qwen4-35B-A3B`);
    expect(cfg.server.port).toBe(5174);
    expect(cfg.llama.port).not.toBe(11434); // the user's Ollama port is never used
    expect(cfg.llama.port).not.toBe(5173);
    expect(BIND_HOST).toBe('127.0.0.1');
  });

  it('expands only a leading ~/', () => {
    expect(expandHome('~/x')).toBe(`${homedir()}/x`);
    expect(expandHome('/abs/~/x')).toBe('/abs/~/x');
  });

  it('rejects a server port that equals the llama port', () => {
    const c = base();
    (c.llama as { port: number }).port = 5174;
    expect(() => parseConfig(c)).toThrow(ConfigError);
  });

  it('rejects an allowed origin that is not localhost', () => {
    const c = base();
    (c.server as { allowedOrigins: string[] }).allowedOrigins = ['https://evil.example'];
    expect(() => parseConfig(c)).toThrow(/localhost origin/);
  });

  it('rejects a plain-http provider URL that is not loopback', () => {
    const c = base();
    (c.providers as { openai: { baseUrl: string } }).openai.baseUrl = 'http://api.example.com';
    expect(() => parseConfig(c)).toThrow(/must be https/);
  });

  it('rejects model file names that try to leave the model directory', () => {
    const c = base();
    ((c.llama as { models: Array<{ model: string }> }).models[0] as { model: string }).model = '../../etc/passwd';
    expect(() => parseConfig(c)).toThrow(/plain file name/);
  });

  it('requires a projector for a model that is marked as having image input', () => {
    const c = base();
    delete ((c.llama as { models: Array<Record<string, unknown>> }).models[0] as Record<string, unknown>).mmproj;
    expect(() => parseConfig(c)).toThrow(/needs an mmproj/);
  });

  it('rejects duplicate model ids and an unknown structured-output mode', () => {
    const c = base();
    const models = (c.llama as { models: Array<Record<string, unknown>> }).models;
    models[1] = { ...(models[0] as object), id: 'qwen4-35b' };
    expect(() => parseConfig(c)).toThrow(/duplicate id/);
    const d = base();
    (((d.llama as { models: Array<{ capabilities: { structuredOutput: string } }> }).models[0]) as { capabilities: { structuredOutput: string } }).capabilities.structuredOutput = 'json';
    expect(() => parseConfig(d)).toThrow(/structuredOutput/);
  });

  it('start settings of a model may not move the server, and its memory is a number', () => {
    const with_ = (extra: object) => {
      const c = base();
      const models = (c.llama as { models: object[] }).models;
      models[0] = { ...models[0], ...extra };
      return () => parseConfig(c);
    };
    expect(with_({ args: ['-fitt', '900'], memoryGiB: 4 })).not.toThrow();
    expect(with_({ binary: '~/other/llama-server', contextSize: 32768 })).not.toThrow();
    expect(with_({ contextSize: 100 })).toThrow(/contextSize/);
    for (const a of ['--host', '--port=80', '--api-key', '--path']) expect(with_({ args: [a] })).toThrow(/may not set/);
    expect(with_({ memoryGiB: 0 })).toThrow(/memoryGiB/);
    expect(with_({ env: { LLAMA_MOE_CACHE_DIRECT_IO: '1' } })).not.toThrow();
    for (const k of ['LLAMA_ARG_HOST', 'LLAMA_API_KEY', 'DYLD_INSERT_LIBRARIES', 'PATH']) expect(with_({ env: { [k]: 'x' } })).toThrow(/may not set/);
    const thinks = { capabilities: { tools: true, parallelToolCalls: false, imageInput: false, reasoningBlocks: true, structuredOutput: 'grammar' } };
    expect(with_({ ...thinks, thinkingTokens: 4096 })).not.toThrow();
    expect(with_({ ...thinks, thinkingTokens: 10 })).toThrow(/thinkingTokens/);
    expect(with_({ capabilities: { ...thinks.capabilities, reasoningBlocks: false }, thinkingTokens: 4096 })).toThrow(/reasoningBlocks/);
  });

  it('only accepts parallel = 1 for the single-user local server', () => {
    const c = base();
    (c.llama as { parallel: number }).parallel = 4;
    expect(() => parseConfig(c)).toThrow(/parallel/);
  });
});

describe('keys', () => {
  it('prefers the environment variable, then the keychain, and reports the source', async () => {
    const store = createKeyStore({
      env: { ANTHROPIC_API_KEY: 'sk-env-KEY-111111111' },
      keychainService: 'svc',
      keychain: { exists: async () => 'present', read: async () => ({ kind: 'value', value: 'sk-keychain-KEY-22222' }) },
    });
    expect(await store.lookup('anthropic')).toEqual({ key: 'sk-env-KEY-111111111', source: 'env' });
    expect(await store.lookup('openai')).toEqual({ key: 'sk-keychain-KEY-22222', source: 'keychain' });
    expect(store.knownSecrets().sort()).toEqual(['sk-env-KEY-111111111', 'sk-keychain-KEY-22222'].sort());
  });

  it('returns undefined when neither source has a key, and ignores blank env values', async () => {
    const store = createKeyStore({ env: { OPENAI_API_KEY: '   ' }, keychainService: 'svc', keychain: { exists: async () => 'absent', read: async () => ({ kind: 'absent' }) } });
    expect(await store.lookup('openai')).toBeUndefined();
    expect(await store.lookup('anthropic')).toBeUndefined();
  });

  it('keeps provider keys out of the environment handed to llama-server', () => {
    const env = scrubbedEnv({ PATH: '/usr/bin', ANTHROPIC_API_KEY: 'x', GITHUB_TOKEN: 'y', DB_PASSWORD: 'z', MY_SECRET: 'w', HOME: '/h' });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h' });
  });
});

describe('redaction and logs', () => {
  it('replaces every known secret in text', () => {
    expect(redact('bad key sk-abcdef123456 in request', ['sk-abcdef123456'])).toBe('bad key [redacted] in request');
  });

  it('ignores very short values, which would mangle ordinary text', () => {
    expect(redact('the cat', ['cat'])).toBe('the cat');
  });
});

describe('host and origin checks', () => {
  it('accepts only the loopback host and localhost on the server port', () => {
    expect(checkHost({ host: '127.0.0.1:5174' }, 5174)).toEqual({ ok: true });
    expect(checkHost({ host: 'LOCALHOST:5174' }, 5174)).toEqual({ ok: true });
    expect(checkHost({ host: 'attacker.example:5174' }, 5174)).toMatchObject({ ok: false, status: 403 });
    expect(checkHost({}, 5174)).toMatchObject({ ok: false, status: 400 });
  });

  it('allows no origin (non-browser clients) and only listed origins otherwise', () => {
    const policy = { port: 5174, allowedOrigins: ['http://localhost:5173'], maxBodyBytes: 1 };
    expect(checkOrigin({}, policy)).toEqual({ ok: true });
    expect(checkOrigin({ origin: 'http://localhost:5173' }, policy)).toEqual({ ok: true });
    expect(checkOrigin({ origin: 'http://localhost:5173/' }, policy)).toMatchObject({ ok: false });
  });
});

describe('sse parser', () => {
  async function parse(chunks: string[]) {
    async function* gen() {
      for (const c of chunks) yield c;
    }
    const out: Array<{ event?: string; data: string }> = [];
    for await (const m of parseSse(gen())) out.push(m);
    return out;
  }

  it('joins frames split across chunks at any byte', async () => {
    const text = 'event: a\ndata: {"x":1}\n\nevent: b\ndata: {"y":2}\n\n';
    const whole = await parse([text]);
    const split = await parse(text.split(''));
    expect(split).toEqual(whole);
    expect(whole).toEqual([
      { event: 'a', data: '{"x":1}' },
      { event: 'b', data: '{"y":2}' },
    ]);
  });

  it('handles CRLF and lone CR endings, and joins multi-line data with newlines', async () => {
    const out = await parse(['event: m\r\ndata: one\r\ndata: two\r\n\r\n', 'data: solo\r\r']);
    expect(out).toEqual([
      { event: 'm', data: 'one\ntwo' },
      { data: 'solo' },
    ]);
  });

  it('ignores comments and emits nothing for a bare event without data', async () => {
    const out = await parse([': keep-alive\n\nevent: empty\n\n']);
    expect(out).toEqual([]);
  });
});

describe('shipped config (review item 9)', () => {
  it('allows only the live app origins, not the 5199 test port', () => {
    const cfg = loadConfig(DEFAULT_CONFIG_PATH);
    expect(cfg.server.allowedOrigins.some((o) => o.includes(':5199'))).toBe(false);
    expect(cfg.server.allowedOrigins).toContain('http://localhost:5173');
  });
});
