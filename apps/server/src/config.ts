// Loads apps/server/ai.config.json (or CAD_AI_CONFIG). Every value is checked here, so the rest of the
// server can trust its types. Paths beginning with "~/" are expanded to the home directory.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LlamaModelConfig {
  id: string;
  displayName: string;
  dir: string;
  model: string;
  mmproj?: string;
  /** Memory it needs while it runs. It does not start with less than this free, so that it cannot bring the computer to a halt. */
  memoryGiB?: number;
  /** Another llama-server for this model only. Left out, it runs with `llama.binary`. */
  binary?: string;
  /** Another context length for this model only. Left out, it has `llama.contextSize`. */
  contextSize?: number;
  /** More start arguments for llama-server, for this model only. A path may begin with "~/". */
  args?: string[];
  /** More environment for llama-server, for this model only: settings of llama.cpp that have no start argument. Names begin with LLAMA_. */
  env?: Record<string, string>;
  /** The model thinks before every reply, for at most so many tokens. They come on top of the length of the reply that the app asks for. */
  thinkingTokens?: number;
  capabilities: {
    tools: boolean;
    parallelToolCalls: boolean;
    imageInput: boolean;
    reasoningBlocks: boolean;
    structuredOutput: 'grammar' | 'none';
  };
}

export interface AiConfig {
  server: { port: number; allowedOrigins: string[]; maxBodyBytes: number; maxConcurrentStreams: number };
  keychainService: string;
  providers: { anthropic: { baseUrl: string; anthropicVersion: string }; openai: { baseUrl: string } };
  llama: {
    binary: string;
    port: number;
    contextSize: number;
    parallel: number;
    cacheRamMiB: number;
    startupTimeoutSec: number;
    models: LlamaModelConfig[];
  };
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

// The bind address is not configurable. It is always loopback (spec 9, ADR-003).
export const BIND_HOST = '127.0.0.1' as const;

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CONFIG_PATH = resolve(here, '..', 'ai.config.json');

export function loadConfig(path: string = process.env.CAD_AI_CONFIG ?? DEFAULT_CONFIG_PATH): AiConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ConfigError(`cannot read AI config at ${path}: ${(e as Error).message}`);
  }
  return parseConfig(raw);
}

export function parseConfig(raw: unknown): AiConfig {
  const r = obj(raw, 'config');
  const server = obj(r.server, 'server');
  const providers = obj(r.providers, 'providers');
  const anthropic = obj(providers.anthropic, 'providers.anthropic');
  const openai = obj(providers.openai, 'providers.openai');
  const llama = obj(r.llama, 'llama');
  const models = arr(llama.models, 'llama.models').map((m, i) => parseLlamaModel(m, `llama.models[${i}]`));
  const ids = new Set<string>();
  for (const m of models) {
    if (ids.has(m.id)) throw new ConfigError(`llama.models: duplicate id "${m.id}"`);
    ids.add(m.id);
  }
  const allowedOrigins = arr(server.allowedOrigins, 'server.allowedOrigins').map((o, i) => {
    const s = str(o, `server.allowedOrigins[${i}]`);
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(s)) {
      throw new ConfigError(`server.allowedOrigins[${i}] must be a localhost origin, got "${s}"`);
    }
    return s;
  });
  const cfg: AiConfig = {
    server: {
      port: int(server.port, 'server.port', 1024, 65535),
      allowedOrigins,
      maxBodyBytes: int(server.maxBodyBytes, 'server.maxBodyBytes', 1024, 64 * 1024 * 1024),
      maxConcurrentStreams: int(server.maxConcurrentStreams, 'server.maxConcurrentStreams', 1, 16),
    },
    keychainService: str(r.keychainService, 'keychainService'),
    providers: {
      anthropic: {
        baseUrl: httpsUrl(anthropic.baseUrl, 'providers.anthropic.baseUrl'),
        anthropicVersion: str(anthropic.anthropicVersion, 'providers.anthropic.anthropicVersion'),
      },
      openai: { baseUrl: httpsUrl(openai.baseUrl, 'providers.openai.baseUrl') },
    },
    llama: {
      binary: expandHome(str(llama.binary, 'llama.binary')),
      port: int(llama.port, 'llama.port', 1024, 65535),
      contextSize: int(llama.contextSize, 'llama.contextSize', 512, 262144),
      parallel: int(llama.parallel, 'llama.parallel', 1, 1),
      cacheRamMiB: int(llama.cacheRamMiB, 'llama.cacheRamMiB', 0, 65536),
      startupTimeoutSec: int(llama.startupTimeoutSec, 'llama.startupTimeoutSec', 10, 1800),
      models,
    },
  };
  if (cfg.server.port === cfg.llama.port) throw new ConfigError('server.port and llama.port must differ');
  return cfg;
}

function parseLlamaModel(v: unknown, path: string): LlamaModelConfig {
  const m = obj(v, path);
  const id = str(m.id, `${path}.id`);
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) throw new ConfigError(`${path}.id must be lowercase letters, digits, dots, dashes or underscores`);
  const caps = obj(m.capabilities, `${path}.capabilities`);
  const so = str(caps.structuredOutput, `${path}.capabilities.structuredOutput`);
  if (so !== 'grammar' && so !== 'none') throw new ConfigError(`${path}.capabilities.structuredOutput must be "grammar" or "none"`);
  const out: LlamaModelConfig = {
    id,
    displayName: str(m.displayName, `${path}.displayName`),
    dir: expandHome(str(m.dir, `${path}.dir`)),
    model: safeFileName(m.model, `${path}.model`),
    capabilities: {
      tools: bool(caps.tools, `${path}.capabilities.tools`),
      parallelToolCalls: bool(caps.parallelToolCalls, `${path}.capabilities.parallelToolCalls`),
      imageInput: bool(caps.imageInput, `${path}.capabilities.imageInput`),
      reasoningBlocks: bool(caps.reasoningBlocks, `${path}.capabilities.reasoningBlocks`),
      structuredOutput: so,
    },
  };
  if (m.mmproj !== undefined) out.mmproj = safeFileName(m.mmproj, `${path}.mmproj`);
  if (m.memoryGiB !== undefined) {
    if (typeof m.memoryGiB !== 'number' || !(m.memoryGiB > 0 && m.memoryGiB < 1024)) throw new ConfigError(`${path}.memoryGiB must be a number of GiB above zero`);
    out.memoryGiB = m.memoryGiB;
  }
  if (m.binary !== undefined) out.binary = expandHome(str(m.binary, `${path}.binary`));
  if (m.contextSize !== undefined) out.contextSize = int(m.contextSize, `${path}.contextSize`, 512, 262144);
  if (m.args !== undefined) {
    out.args = arr(m.args, `${path}.args`).map((a, i) => expandHome(str(a, `${path}.args[${i}]`)));
    // The address, the port and the key are never a matter of the model.
    const fixed = out.args.find((a) => /^--(host|port|api-key.*|path|tools)(=|$)/.test(a));
    if (fixed) throw new ConfigError(`${path}.args may not set ${fixed}`);
  }
  if (m.env !== undefined) {
    out.env = Object.fromEntries(Object.entries(obj(m.env, `${path}.env`)).map(([k, x]) => [k, str(x, `${path}.env.${k}`)]));
    // Every LLAMA_ARG_ is a start argument too, and those are checked above.
    const wrong = Object.keys(out.env).find((k) => !/^LLAMA_[A-Z0-9_]+$/.test(k) || /^LLAMA_(ARG_|API_KEY)/.test(k));
    if (wrong) throw new ConfigError(`${path}.env may not set ${wrong}`);
  }
  if (m.thinkingTokens !== undefined) {
    out.thinkingTokens = int(m.thinkingTokens, `${path}.thinkingTokens`, 256, 32768);
    if (!out.capabilities.reasoningBlocks) throw new ConfigError(`${path}: thinkingTokens needs a model with reasoningBlocks`);
  }
  if (out.capabilities.imageInput && out.mmproj === undefined) {
    throw new ConfigError(`${path}: imageInput needs an mmproj file`);
  }
  return out;
}

// A file name inside the model directory: no separators, no parent references.
function safeFileName(v: unknown, path: string): string {
  const s = str(v, path);
  if (s.includes('/') || s.includes('\\') || s === '.' || s === '..' || isAbsolute(s)) {
    throw new ConfigError(`${path} must be a plain file name inside the model directory`);
  }
  return s;
}

function obj(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ConfigError(`${path} must be an object`);
  return v as Record<string, unknown>;
}
function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) throw new ConfigError(`${path} must be an array`);
  return v;
}
function str(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new ConfigError(`${path} must be a non-empty string`);
  return v;
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') throw new ConfigError(`${path} must be true or false`);
  return v;
}
function int(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new ConfigError(`${path} must be an integer from ${min} to ${max}`);
  }
  return v;
}
function httpsUrl(v: unknown, path: string): string {
  const s = str(v, path);
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new ConfigError(`${path} is not a URL`);
  }
  const localTest = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  if (u.protocol !== 'https:' && !localTest) throw new ConfigError(`${path} must be https`);
  return s.replace(/\/+$/, '');
}
