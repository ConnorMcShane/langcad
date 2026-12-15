// Shapes of the JSON the backend returns (apps/server/src/app.ts). Checked here because the backend is a separate
// process: a mismatch becomes a ProtocolError with a clear message, not a crash deep in the UI.

import type { LLMCapabilities, LLMModel } from '@cad/ai';
import { ProtocolError } from './events';

export type ProviderChoice = 'llamacpp' | 'anthropic' | 'openai';
/** 'unavailable': the backend could not ask the macOS Keychain (locked, or access denied). Not the same as 'none'. */
export type KeySource = 'env' | 'keychain' | 'none' | 'unavailable';

export type LocalModelState =
  | { status: 'stopped' }
  | { status: 'starting'; modelId: string }
  | { status: 'ready'; modelId: string; port: number }
  | { status: 'failed'; modelId?: string; reason: string }
  | { status: 'stopping'; modelId: string };

export interface Health {
  status: 'ok';
  llama: LocalModelState;
  keys: { anthropic: KeySource; openai: KeySource };
}

export interface ProviderInfo {
  id: ProviderChoice;
  displayName: string;
  available: boolean;
  reason?: string;
}

export interface LocalModelInfo {
  id: string;
  displayName: string;
  capabilities: LLMCapabilities;
  hasVision: boolean;
}

export interface LlamaView {
  state: LocalModelState;
  models: LocalModelInfo[];
  /** Present when a start request failed. The message is already scrubbed by the backend. */
  error?: { code: string; message: string };
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function obj(v: unknown, what: string): Obj {
  if (!isObj(v)) throw new ProtocolError(`${what} is not an object`);
  return v;
}

function str(o: Obj, key: string, what: string): string {
  if (!isStr(o[key])) throw new ProtocolError(`${what}.${key} must be a string`);
  return o[key] as string;
}

export const KEY_SOURCES: readonly KeySource[] = ['env', 'keychain', 'none', 'unavailable'];
export const PROVIDER_IDS: readonly ProviderChoice[] = ['llamacpp', 'anthropic', 'openai'];

export function parseLocalState(v: unknown): LocalModelState {
  const o = obj(v, 'llama state');
  switch (o.status) {
    case 'stopped':
      return { status: 'stopped' };
    case 'starting':
      return { status: 'starting', modelId: str(o, 'modelId', 'llama state') };
    case 'stopping':
      return { status: 'stopping', modelId: str(o, 'modelId', 'llama state') };
    case 'ready':
      if (typeof o.port !== 'number') throw new ProtocolError('llama state.port must be a number');
      return { status: 'ready', modelId: str(o, 'modelId', 'llama state'), port: o.port };
    case 'failed':
      return {
        status: 'failed',
        reason: str(o, 'reason', 'llama state'),
        ...(isStr(o.modelId) ? { modelId: o.modelId } : {}),
      };
    default:
      throw new ProtocolError('llama state has an unknown status');
  }
}

export function parseHealth(v: unknown): Health {
  const o = obj(v, 'health');
  if (o.status !== 'ok') throw new ProtocolError('health.status is not ok');
  const keys = obj(o.keys, 'health.keys');
  const source = (k: string): KeySource => {
    const s = keys[k];
    if (!KEY_SOURCES.includes(s as KeySource)) throw new ProtocolError(`health.keys.${k} is unknown`);
    return s as KeySource;
  };
  return {
    status: 'ok',
    llama: parseLocalState(o.llama),
    keys: { anthropic: source('anthropic'), openai: source('openai') },
  };
}

export function parseProviders(v: unknown): ProviderInfo[] {
  const o = obj(v, 'providers');
  if (!Array.isArray(o.providers)) throw new ProtocolError('providers.providers must be an array');
  return o.providers.map((p, i) => {
    const q = obj(p, `providers[${i}]`);
    if (!PROVIDER_IDS.includes(q.id as ProviderChoice)) throw new ProtocolError(`providers[${i}].id is unknown`);
    if (typeof q.available !== 'boolean') throw new ProtocolError(`providers[${i}].available must be a boolean`);
    const info: ProviderInfo = {
      id: q.id as ProviderChoice,
      displayName: str(q, 'displayName', `providers[${i}]`),
      available: q.available,
    };
    if (isStr(q.reason)) info.reason = q.reason;
    return info;
  });
}

export function parseLlamaView(v: unknown): LlamaView {
  const o = obj(v, 'llama view');
  if (!Array.isArray(o.models)) throw new ProtocolError('llama view.models must be an array');
  const models = o.models.map((m, i): LocalModelInfo => {
    const q = obj(m, `llama view.models[${i}]`);
    const caps = obj(q.capabilities, `llama view.models[${i}].capabilities`);
    return {
      id: str(q, 'id', `llama view.models[${i}]`),
      displayName: str(q, 'displayName', `llama view.models[${i}]`),
      capabilities: caps as unknown as LLMCapabilities,
      hasVision: q.hasVision === true,
    };
  });
  const view: LlamaView = { state: parseLocalState(o.state), models };
  if (isObj(o.error)) view.error = { code: str(o.error, 'code', 'error'), message: str(o.error, 'message', 'error') };
  return view;
}

export function parseModels(v: unknown): LLMModel[] {
  const o = obj(v, 'models');
  if (!Array.isArray(o.models)) throw new ProtocolError('models.models must be an array');
  return o.models.map((m, i) => {
    const q = obj(m, `models[${i}]`);
    obj(q.capabilities, `models[${i}].capabilities`);
    return q as unknown as LLMModel;
  });
}

/** The backend's error body: { error: { code, message } }. Returns what it could read. */
export function parseErrorBody(v: unknown): { code?: string; message?: string } {
  if (!isObj(v) || !isObj(v.error)) return {};
  const out: { code?: string; message?: string } = {};
  if (isStr(v.error.code)) out.code = v.error.code;
  if (isStr(v.error.message)) out.message = v.error.message;
  return out;
}
