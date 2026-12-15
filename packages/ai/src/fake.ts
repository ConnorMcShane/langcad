// Scripted provider for tests. It makes no network calls. Each turn is a fixed list of stream events,
// optionally ending early (drop), hanging until cancelled, or throwing before the stream starts.

import { collect } from './core.js';
import type { JsonValue, LLMCapabilities, LLMModel, LLMProvider, LLMRequest, LLMResponse, LLMStreamEvent, ParsedArgs } from './types.js';
import { LLMError } from './types.js';

export const FULL_CAPABILITIES: LLMCapabilities = {
  streaming: true,
  tools: true,
  parallelToolCalls: true,
  toolArgStreaming: true,
  toolChoice: { auto: true, required: true, named: true, none: true },
  structuredOutput: 'provider-strict',
  structuredOutputWithTools: false,
  imageInput: true,
  reasoningBlocks: true,
};

export type FakeEnd =
  | { kind: 'as-scripted' } // events are sent as given; a finish event should be among them
  | { kind: 'drop' } // the stream closes with no further events
  | { kind: 'hang' } // after the events, wait until the request signal aborts, then fail as cancelled
  | { kind: 'throw'; error: Error }; // throw from stream() before any event

export interface FakeTurn {
  events: LLMStreamEvent[];
  end?: FakeEnd;
}

export class FakeProvider implements LLMProvider {
  readonly id = 'fake' as const;
  readonly requests: LLMRequest[] = [];
  private turns: FakeTurn[];
  private caps: LLMCapabilities;

  constructor(turns: FakeTurn[], caps: LLMCapabilities = FULL_CAPABILITIES) {
    this.turns = [...turns];
    this.caps = caps;
  }

  async getCapabilities(_model: string): Promise<LLMCapabilities> {
    return this.caps;
  }

  async getModels(): Promise<LLMModel[]> {
    return [{ id: 'fake-model', capabilitySource: 'config', capabilities: this.caps }];
  }

  async generate(req: LLMRequest): Promise<LLMResponse> {
    return collect(req.model, this.stream(req));
  }

  async *stream(req: LLMRequest): AsyncGenerator<LLMStreamEvent> {
    this.requests.push(snapshot(req));
    const turn = this.turns.shift();
    if (!turn) throw new Error('FakeProvider: no scripted turn left');
    const end = turn.end ?? { kind: 'as-scripted' };
    if (end.kind === 'throw') throw end.error;
    for (const ev of turn.events) {
      if (req.signal?.aborted) return;
      yield ev;
    }
    if (end.kind === 'drop') return;
    if (end.kind === 'hang') {
      await new Promise<void>((resolve) => {
        if (req.signal?.aborted) return resolve();
        req.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new LLMError('cancelled', 'request cancelled', { provider: 'fake', retryable: false });
    }
  }

  get remainingTurns(): number {
    return this.turns.length;
  }
}

// Copies the request so later mutation by the loop does not change what a test recorded.
function snapshot(req: LLMRequest): LLMRequest {
  return JSON.parse(JSON.stringify({ ...req, signal: undefined })) as LLMRequest;
}

// Helpers that build the event sequences real adapters would emit.
export function textTurn(text: string, finish: 'stop' | 'length' = 'stop'): FakeTurn {
  return {
    events: [
      { type: 'start', model: 'fake-model' },
      { type: 'text_delta', index: 0, text },
      { type: 'finish', reason: finish },
    ],
  };
}

export function toolTurn(calls: Array<{ callId: string; name: string; args: string }>): FakeTurn {
  const events: LLMStreamEvent[] = [{ type: 'start', model: 'fake-model' }];
  calls.forEach((c, i) => {
    const index = i + 1;
    events.push({ type: 'tool_call_start', index, callId: c.callId, name: c.name });
    // Split the arguments into two fragments to exercise accumulation.
    const mid = Math.floor(c.args.length / 2);
    events.push({ type: 'tool_call_args_delta', index, callId: c.callId, partialJson: c.args.slice(0, mid) });
    events.push({ type: 'tool_call_args_delta', index, callId: c.callId, partialJson: c.args.slice(mid) });
    events.push({ type: 'tool_call_end', index, callId: c.callId, args: parseArgs(c.args) });
  });
  events.push({ type: 'finish', reason: 'tool_calls' });
  return { events };
}

function parseArgs(raw: string): ParsedArgs {
  try {
    return { ok: true, input: JSON.parse(raw) as JsonValue };
  } catch (e) {
    return { ok: false, raw, reason: (e as Error).message };
  }
}
