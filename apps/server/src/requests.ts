// Validates the JSON the browser sends for one model turn. Everything from the browser is untrusted.
// Unknown fields are rejected. There is no field for a provider URL, a key, or an abort signal.

import { assertSupportedSchema, SchemaError, ToolRegistry, type ImageMediaType, type LLMRequest, type Message, type ContentPart, type ToolDef, type ToolChoice, type OutputSpec, type JsonValue, type ProviderId } from '@cad/ai';

export const PROVIDERS: readonly ProviderId[] = ['anthropic', 'openai', 'llamacpp'];

export interface ChatBody {
  requestId: string;
  provider: ProviderId;
  request: LLMRequest;
}

export interface RequestLimits {
  maxImageBase64Chars: number;
}

export const DEFAULT_LIMITS: RequestLimits = { maxImageBase64Chars: 12 * 1024 * 1024 };

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

const TOP_KEYS = new Set(['requestId', 'provider', 'model', 'system', 'messages', 'tools', 'toolChoice', 'parallelToolCalls', 'output', 'maxOutputTokens', 'temperature', 'thinking']);
const MEDIA_TYPES: readonly ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const MODEL = /^[A-Za-z0-9._:/-]{1,128}$/;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

class Bad extends Error {}
const fail = (path: string, msg: string): never => {
  throw new Bad(`${path}: ${msg}`);
};

function obj(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'must be an object');
  return v as Record<string, unknown>;
}
function arr(v: unknown, path: string, min: number, max: number): unknown[] {
  if (!Array.isArray(v)) fail(path, 'must be an array');
  const a = v as unknown[];
  if (a.length < min || a.length > max) fail(path, `must have ${min} to ${max} items`);
  return a;
}
function str(v: unknown, path: string, max: number, min = 0): string {
  if (typeof v !== 'string') fail(path, 'must be a string');
  const s = v as string;
  if (s.length < min || s.length > max) fail(path, `must be ${min} to ${max} characters`);
  return s;
}
function onlyKeys(o: Record<string, unknown>, allowed: string[], path: string): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(path, `unknown field "${k}"`);
}

function parseImage(v: unknown, path: string, limits: RequestLimits) {
  const o = obj(v, path);
  onlyKeys(o, ['type', 'source'], path);
  const src = obj(o.source, `${path}.source`);
  onlyKeys(src, ['kind', 'mediaType', 'data'], `${path}.source`);
  if (src.kind !== 'base64') fail(`${path}.source.kind`, 'must be "base64"; the browser cannot supply image URLs');
  const mediaType = str(src.mediaType, `${path}.source.mediaType`, 32);
  if (!MEDIA_TYPES.includes(mediaType as ImageMediaType)) fail(`${path}.source.mediaType`, 'unsupported image type');
  const data = str(src.data, `${path}.source.data`, limits.maxImageBase64Chars);
  if (!BASE64.test(data) || data.length % 4 === 1) fail(`${path}.source.data`, 'is not base64');
  return { type: 'image' as const, source: { kind: 'base64' as const, mediaType: mediaType as ImageMediaType, data } };
}

function parseJsonValue(v: unknown, path: string): JsonValue {
  const s = JSON.stringify(v);
  if (s === undefined) fail(path, 'must be JSON');
  if (s.length > 256 * 1024) fail(path, 'is too large');
  return JSON.parse(s) as JsonValue;
}

function parseToolResultContent(v: unknown, path: string, limits: RequestLimits) {
  return arr(v, path, 0, 20).map((p, i) => {
    const o = obj(p, `${path}[${i}]`);
    if (o.type === 'text') {
      onlyKeys(o, ['type', 'text'], `${path}[${i}]`);
      return { type: 'text' as const, text: str(o.text, `${path}[${i}].text`, 200_000) };
    }
    if (o.type === 'image') return parseImage(o, `${path}[${i}]`, limits) as { type: 'image'; source: never };
    return fail(`${path}[${i}].type`, 'must be "text" or "image"');
  });
}

function parsePart(role: Message['role'], v: unknown, path: string, limits: RequestLimits): ContentPart {
  const o = obj(v, path);
  const t = o.type;
  const allowedByRole: Record<Message['role'], string[]> = {
    user: ['text', 'image'],
    assistant: ['text', 'tool_call', 'reasoning'],
    tool: ['tool_result'],
  };
  if (typeof t !== 'string' || !allowedByRole[role].includes(t)) fail(`${path}.type`, `"${String(t)}" is not allowed in a ${role} message`);
  switch (t) {
    case 'text':
      onlyKeys(o, ['type', 'text'], path);
      return { type: 'text', text: str(o.text, `${path}.text`, 200_000) };
    case 'image':
      return parseImage(o, path, limits);
    case 'tool_call': {
      onlyKeys(o, ['type', 'callId', 'name', 'input'], path);
      const name = str(o.name, `${path}.name`, 64);
      if (!NAME.test(name)) fail(`${path}.name`, 'is not a valid tool name');
      const input = parseJsonValue(o.input, `${path}.input`);
      if (typeof input !== 'object' || input === null || Array.isArray(input)) fail(`${path}.input`, 'must be an object');
      return { type: 'tool_call', callId: str(o.callId, `${path}.callId`, 128, 1), name, input };
    }
    case 'tool_result': {
      onlyKeys(o, ['type', 'callId', 'isError', 'content'], path);
      const isError = o.isError === undefined ? undefined : o.isError === true;
      const out: ContentPart = {
        type: 'tool_result',
        callId: str(o.callId, `${path}.callId`, 128, 1),
        content: parseToolResultContent(o.content, `${path}.content`, limits) as never,
      };
      if (isError !== undefined) out.isError = isError;
      return out;
    }
    case 'reasoning': {
      onlyKeys(o, ['type', 'text', 'provider', 'signature'], path);
      const r: ContentPart = { type: 'reasoning', text: str(o.text, `${path}.text`, 200_000) };
      if (o.signature !== undefined) (r as { signature?: string }).signature = str(o.signature, `${path}.signature`, 20_000);
      return r;
    }
    default:
      return fail(`${path}.type`, 'unknown part type');
  }
}

function parseMessage(v: unknown, path: string, limits: RequestLimits): Message {
  const o = obj(v, path);
  onlyKeys(o, ['role', 'content'], path);
  if (o.role !== 'user' && o.role !== 'assistant' && o.role !== 'tool') fail(`${path}.role`, 'must be user, assistant or tool');
  const role = o.role as Message['role'];
  const content = arr(o.content, `${path}.content`, 1, 100).map((p, i) => parsePart(role, p, `${path}.content[${i}]`, limits));
  return { role, content } as Message;
}

function parseTools(v: unknown): ToolDef[] {
  const list = arr(v, 'tools', 1, 64);
  const registry = new ToolRegistry();
  return list.map((t, i) => {
    const path = `tools[${i}]`;
    const o = obj(t, path);
    onlyKeys(o, ['name', 'description', 'inputSchema', 'strict'], path);
    const def: ToolDef = {
      name: str(o.name, `${path}.name`, 64, 1),
      description: str(o.description, `${path}.description`, 4000, 1),
      inputSchema: obj(o.inputSchema, `${path}.inputSchema`),
    };
    if (o.strict !== undefined) {
      const strict = o.strict;
      if (typeof strict !== 'boolean') throw new Bad(`${path}.strict: must be a boolean`);
      def.strict = strict;
    }
    try {
      registry.register(def);
    } catch (e) {
      if (e instanceof SchemaError || e instanceof Error) fail(path, e.message);
    }
    return def;
  });
}

function parseToolChoice(v: unknown): ToolChoice {
  const o = obj(v, 'toolChoice');
  if (o.type === 'tool') {
    onlyKeys(o, ['type', 'name'], 'toolChoice');
    return { type: 'tool', name: str(o.name, 'toolChoice.name', 64, 1) };
  }
  onlyKeys(o, ['type'], 'toolChoice');
  if (o.type === 'auto' || o.type === 'none' || o.type === 'required') return { type: o.type };
  return fail('toolChoice.type', 'must be auto, none, required or tool');
}

function parseOutput(v: unknown): OutputSpec {
  const o = obj(v, 'output');
  if (o.kind === 'text') {
    onlyKeys(o, ['kind'], 'output');
    return { kind: 'text' };
  }
  onlyKeys(o, ['kind', 'name', 'schema'], 'output');
  if (o.kind !== 'json_schema') fail('output.kind', 'must be text or json_schema');
  const name = str(o.name, 'output.name', 64, 1);
  if (!NAME.test(name)) fail('output.name', 'is not a valid name');
  const schema = obj(o.schema, 'output.schema');
  try {
    assertSupportedSchema(schema, 'output.schema');
  } catch (e) {
    fail('output.schema', (e as Error).message);
  }
  return { kind: 'json_schema', name, schema };
}

// Parses the body. Returns a typed request or a reason the browser can show.
export function parseChatBody(raw: unknown, limits: RequestLimits = DEFAULT_LIMITS): Parsed<ChatBody> {
  try {
    const o = obj(raw, 'body');
    onlyKeys(o, [...TOP_KEYS], 'body');
    const requestId = str(o.requestId, 'requestId', 64, 8);
    if (!ID.test(requestId)) fail('requestId', 'must be 8 to 64 letters, digits, dashes or underscores');
    const provider = o.provider;
    if (typeof provider !== 'string' || !PROVIDERS.includes(provider as ProviderId)) fail('provider', 'is not a known provider');
    const model = str(o.model, 'model', 128, 1);
    if (!MODEL.test(model)) fail('model', 'has characters that are not allowed');
    const request: LLMRequest = {
      model,
      messages: arr(o.messages, 'messages', 1, 200).map((m, i) => parseMessage(m, `messages[${i}]`, limits)),
    };
    if (o.system !== undefined) request.system = str(o.system, 'system', 32_000);
    if (o.tools !== undefined) request.tools = parseTools(o.tools);
    if (o.toolChoice !== undefined) request.toolChoice = parseToolChoice(o.toolChoice);
    if (o.parallelToolCalls !== undefined) {
      if (typeof o.parallelToolCalls !== 'boolean') fail('parallelToolCalls', 'must be a boolean');
      request.parallelToolCalls = o.parallelToolCalls as boolean;
    }
    if (o.output !== undefined) request.output = parseOutput(o.output);
    if (o.maxOutputTokens !== undefined) {
      if (typeof o.maxOutputTokens !== 'number' || !Number.isInteger(o.maxOutputTokens) || o.maxOutputTokens < 1 || o.maxOutputTokens > 8192) {
        fail('maxOutputTokens', 'must be an integer from 1 to 8192');
      }
      request.maxOutputTokens = o.maxOutputTokens as number;
    }
    if (o.temperature !== undefined) {
      if (typeof o.temperature !== 'number' || !(o.temperature >= 0 && o.temperature <= 2)) fail('temperature', 'must be from 0 to 2');
      request.temperature = o.temperature as number;
    }
    if (o.thinking !== undefined) {
      if (o.thinking !== 'off' && o.thinking !== 'on') fail('thinking', 'must be off or on');
      request.thinking = o.thinking as 'off' | 'on';
    }
    return { ok: true, value: { requestId, provider: provider as ProviderId, request } };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, reason: e.message };
    throw e;
  }
}
