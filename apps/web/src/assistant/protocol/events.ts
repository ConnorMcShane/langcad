// Maps one SSE message from POST /api/chat/stream to a typed frame. The backend sends each LLMStreamEvent
// (ADR-003) as an SSE event named after its type, plus one "end" event of its own. Everything here is
// untrusted: known types are checked field by field, and unknown event names are ignored rather than
// treated as errors, so a newer backend can add events without breaking this page.

import type { FinishReason, LLMStreamEvent, ParsedArgs } from '@cad/ai';
import type { SseMessage } from './sse';

/** An error as the backend sends it. The backend flattens LLMError, so the browser type is flat too. */
export interface WireError {
  code: string;
  message: string;
  retryable: boolean;
  status?: number;
  providerType?: string;
  requestId?: string;
}

/** Every shared stream event, with the error variant replaced by the flat wire form. */
export type TurnEvent = Exclude<LLMStreamEvent, { type: 'error' }> | { type: 'error'; error: WireError };

/** The backend's closing event. `status` is "ok", "cancelled" or an error code. */
export interface TurnEnd {
  type: 'end';
  requestId: string;
  status: string;
  events: number;
}

export type TurnFrame = TurnEvent | TurnEnd;

/** Thrown when a known event arrives with a shape the browser cannot use. */
export class ProtocolError extends Error {
  override readonly name = 'ProtocolError';
}

const LLM_TYPES = new Set<string>([
  'start',
  'text_delta',
  'reasoning_delta',
  'tool_call_start',
  'tool_call_args_delta',
  'tool_call_end',
  'usage',
  'finish',
  'reasoning_signature',
  'notice',
  'error',
]);

const FINISH_REASONS: readonly FinishReason[] = ['stop', 'tool_calls', 'length', 'refusal', 'paused', 'cancelled', 'error'];

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function need(o: Obj, key: string, kind: 'string' | 'number' | 'boolean'): void {
  if (typeof o[key] !== kind) throw new ProtocolError(`event field "${key}" must be a ${kind}`);
}

function optional(o: Obj, key: string, kind: 'string' | 'number'): void {
  if (o[key] !== undefined && typeof o[key] !== kind) throw new ProtocolError(`event field "${key}" must be a ${kind}`);
}

function parseError(v: unknown): WireError {
  if (!isObj(v)) throw new ProtocolError('error event has no error object');
  need(v, 'code', 'string');
  need(v, 'message', 'string');
  need(v, 'retryable', 'boolean');
  optional(v, 'status', 'number');
  optional(v, 'providerType', 'string');
  optional(v, 'requestId', 'string');
  return v as unknown as WireError;
}

/**
 * Parses one SSE message. Returns undefined for event names this page does not know. Throws ProtocolError when a
 * known event is malformed, because the page would otherwise show a wrong answer.
 */
export function parseTurnFrame(msg: SseMessage): TurnFrame | undefined {
  if (msg.event !== 'end' && !LLM_TYPES.has(msg.event)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(msg.data);
  } catch {
    throw new ProtocolError(`event "${msg.event}" is not JSON`);
  }
  if (!isObj(raw)) throw new ProtocolError(`event "${msg.event}" is not an object`);

  if (msg.event === 'end') {
    need(raw, 'requestId', 'string');
    need(raw, 'status', 'string');
    need(raw, 'events', 'number');
    return { type: 'end', requestId: raw.requestId as string, status: raw.status as string, events: raw.events as number };
  }

  if (raw.type !== msg.event) throw new ProtocolError(`event "${msg.event}" carries type "${String(raw.type)}"`);
  switch (msg.event) {
    case 'start':
      need(raw, 'model', 'string');
      optional(raw, 'requestId', 'string');
      return { type: 'start', model: raw.model as string };
    case 'text_delta':
    case 'reasoning_delta':
      need(raw, 'index', 'number');
      need(raw, 'text', 'string');
      return { type: msg.event, index: raw.index as number, text: raw.text as string };
    case 'tool_call_start':
      need(raw, 'index', 'number');
      need(raw, 'callId', 'string');
      need(raw, 'name', 'string');
      return { type: 'tool_call_start', index: raw.index as number, callId: raw.callId as string, name: raw.name as string };
    case 'tool_call_args_delta':
      need(raw, 'index', 'number');
      need(raw, 'callId', 'string');
      need(raw, 'partialJson', 'string');
      return { type: 'tool_call_args_delta', index: raw.index as number, callId: raw.callId as string, partialJson: raw.partialJson as string };
    case 'tool_call_end':
      need(raw, 'index', 'number');
      need(raw, 'callId', 'string');
      if (!isObj(raw.args) || typeof raw.args.ok !== 'boolean') throw new ProtocolError('tool_call_end has no args');
      if (raw.args.ok && !('input' in raw.args)) throw new ProtocolError('successful tool_call_end has no input');
      if (!raw.args.ok && (typeof raw.args.raw !== 'string' || typeof raw.args.reason !== 'string')) throw new ProtocolError('invalid tool_call_end has no error details');
      return { type: 'tool_call_end', index: raw.index as number, callId: raw.callId as string, args: raw.args as ParsedArgs };
    case 'usage':
      optional(raw, 'inputTokens', 'number');
      optional(raw, 'outputTokens', 'number');
      return { type: 'usage', inputTokens: raw.inputTokens as number | undefined, outputTokens: raw.outputTokens as number | undefined };
    case 'finish':
      if (!FINISH_REASONS.includes(raw.reason as FinishReason)) throw new ProtocolError('finish has an unknown reason');
      optional(raw, 'rawReason', 'string');
      return { type: 'finish', reason: raw.reason as FinishReason, rawReason: raw.rawReason as string | undefined };
    case 'reasoning_signature':
      need(raw, 'index', 'number');
      need(raw, 'signature', 'string');
      return { type: 'reasoning_signature', index: raw.index as number, signature: raw.signature as string };
    case 'notice':
      need(raw, 'code', 'string');
      need(raw, 'message', 'string');
      return { type: 'notice', code: raw.code as string, message: raw.message as string };
    case 'error':
      return { type: 'error', error: parseError(raw.error) };
    default:
      return undefined;
  }
}
