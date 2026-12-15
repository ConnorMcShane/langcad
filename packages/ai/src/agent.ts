// The assistant loop: stream a model turn, run its tool calls through an injected executor, return
// results (including errors) to the model, and repeat until the model stops calling tools.
//
// Rules:
// - Arguments are validated against the tool schema before the executor runs. Invalid arguments,
//   unknown tools and malformed JSON become tool errors returned to the model. The executor never sees them.
// - An executor that throws, or that exceeds the tool timeout, becomes a tool error too.
// - Calls in one turn run in order, one at a time, so each mutation lands in sequence.
// - maxSteps bounds model calls. Reaching it ends the run with status 'step_limit'.
// - Cancellation through the signal ends the run with status 'cancelled' at the next checkpoint.
//   The provider stream and the executor both receive the signal.
// - A dropped stream, a stream error or a provider exception ends the run with status 'error'.

import { checkCapabilities, StreamAccumulator } from './core.js';
import { formatIssues, type ToolRegistry } from './tools.js';
import type {
  ContentPart,
  FinishReason,
  JsonValue,
  LLMError,
  LLMProvider,
  LLMRequest,
  LLMStreamEvent,
  Message,
  ProviderId,
  ToolChoice,
  ToolResultPart,
} from './types.js';
import { LLMError as LLMErrorClass } from './types.js';

export interface ToolCallRequest {
  callId: string;
  name: string;
  input: JsonValue; // already validated against the tool's schema
}

export type ToolOutcome = { ok: true; content: ToolResultPart[] } | { ok: false; message: string };

export interface ToolExecutor {
  // Applies one call. The implementation should check signal and stop early when it fires.
  execute(call: ToolCallRequest, ctx: { signal: AbortSignal }): Promise<ToolOutcome>;
}

export interface AgentOptions {
  provider: LLMProvider;
  model: string;
  system?: string;
  tools: ToolRegistry;
  executor: ToolExecutor;
  messages: Message[]; // history, ending with the user's request
  maxSteps?: number; // model calls per run, default 8
  toolTimeoutMs?: number; // per tool call, default 30000
  maxOutputTokens?: number;
  toolChoice?: ToolChoice;
  thinking?: 'off' | 'on';
  signal?: AbortSignal;
}

export type AgentStatus = 'completed' | 'step_limit' | 'cancelled' | 'error';

export interface AgentResult {
  status: AgentStatus;
  messages: Message[];
  steps: number;
  finish?: FinishReason;
  error?: LLMError;
}

export type AgentEvent =
  | { type: 'step_start'; step: number }
  | { type: 'stream'; event: LLMStreamEvent }
  | { type: 'tool_start'; callId: string; name: string }
  | { type: 'tool_result'; callId: string; name: string; isError: boolean; message?: string }
  | { type: 'done'; result: AgentResult };

const DEFAULT_MAX_STEPS = 8;
const DEFAULT_TOOL_TIMEOUT_MS = 30_000;
const MAX_TOOL_MESSAGE = 1000;

function clip(s: string): string {
  return s.length > MAX_TOOL_MESSAGE ? `${s.slice(0, MAX_TOOL_MESSAGE)}...` : s;
}

// Runs one agent session. The final event is always 'done'.
export async function* runAgent(opts: AgentOptions): AsyncGenerator<AgentEvent, void> {
  const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
  const toolTimeoutMs = opts.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  const signal = opts.signal ?? new AbortController().signal;
  const history: Message[] = [...opts.messages];
  let steps = 0;

  const finish = (status: AgentStatus, extra: Partial<AgentResult> = {}): AgentEvent => ({
    type: 'done',
    result: { status, messages: history, steps, ...extra },
  });

  const buildRequest = (): LLMRequest => ({
    model: opts.model,
    ...(opts.system !== undefined ? { system: opts.system } : {}),
    messages: history,
    tools: opts.tools.list(),
    ...(opts.toolChoice !== undefined ? { toolChoice: opts.toolChoice } : {}),
    ...(opts.maxOutputTokens !== undefined ? { maxOutputTokens: opts.maxOutputTokens } : {}),
    ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}),
    signal,
  });

  if (signal.aborted) {
    yield finish('cancelled');
    return;
  }

  // Capability gate: refuse before any network call if the model cannot honour the request.
  let caps;
  try {
    caps = await opts.provider.getCapabilities(opts.model);
  } catch (e) {
    yield finish('error', { error: asLLMError(e, opts.provider.id) });
    return;
  }
  const problems = checkCapabilities(caps, buildRequest(), opts.provider.id);
  if (problems.length > 0) {
    yield finish('error', { error: problems[0] as LLMError });
    return;
  }

  while (true) {
    if (signal.aborted) {
      yield finish('cancelled');
      return;
    }
    if (steps >= maxSteps) {
      yield finish('step_limit');
      return;
    }
    steps += 1;
    yield { type: 'step_start', step: steps };

    // 1. Stream one model turn.
    const acc = new StreamAccumulator(opts.model);
    try {
      for await (const ev of opts.provider.stream(buildRequest())) {
        acc.push(ev);
        yield { type: 'stream', event: ev };
      }
    } catch (e) {
      if (signal.aborted) {
        yield finish('cancelled');
      } else {
        yield finish('error', { error: asLLMError(e, opts.provider.id) });
      }
      return;
    }
    if (signal.aborted) {
      yield finish('cancelled');
      return;
    }

    // 2. Close the turn. A stream that ended without a finish event throws here.
    let turn;
    try {
      turn = acc.result();
    } catch (e) {
      yield finish('error', { error: asLLMError(e, opts.provider.id) });
      return;
    }
    history.push(turn.message);

    if (turn.finish === 'cancelled') {
      yield finish('cancelled', { finish: turn.finish });
      return;
    }

    const calls = turn.message.content.filter((p): p is Extract<ContentPart, { type: 'tool_call' }> => p.type === 'tool_call');
    if (calls.length === 0) {
      yield finish('completed', { finish: turn.finish });
      return;
    }

    // 3. Run each call in order. Every call gets a result, so the provider sees a complete turn.
    const resultParts: ContentPart[] = [];
    for (const call of calls) {
      if (signal.aborted) {
        yield finish('cancelled');
        return;
      }
      yield { type: 'tool_start', callId: call.callId, name: call.name };
      const outcome = await runOneCall(call, turn.malformed, opts, signal, toolTimeoutMs);
      if (signal.aborted) {
        yield finish('cancelled');
        return;
      }
      if (outcome.ok) {
        resultParts.push({ type: 'tool_result', callId: call.callId, content: outcome.content });
        yield { type: 'tool_result', callId: call.callId, name: call.name, isError: false };
      } else {
        resultParts.push({
          type: 'tool_result',
          callId: call.callId,
          isError: true,
          content: [{ type: 'text', text: outcome.message }],
        });
        yield { type: 'tool_result', callId: call.callId, name: call.name, isError: true, message: outcome.message };
      }
    }
    history.push({ role: 'tool', content: resultParts });
  }
}

type CallOutcome = { ok: true; content: ToolResultPart[] } | { ok: false; message: string };

async function runOneCall(
  call: Extract<ContentPart, { type: 'tool_call' }>,
  malformed: Map<string, string>,
  opts: AgentOptions,
  runSignal: AbortSignal,
  toolTimeoutMs: number,
): Promise<CallOutcome> {
  const raw = malformed.get(call.callId);
  if (raw !== undefined) {
    return { ok: false, message: clip(`The arguments for "${call.name}" were not valid JSON. Send a complete JSON object.\nReceived: ${raw.slice(0, 200)}`) };
  }
  if (!opts.tools.get(call.name)) {
    return { ok: false, message: `Unknown tool "${clip(call.name)}". Available tools: ${opts.tools.list().map((t) => t.name).join(', ')}` };
  }
  const v = opts.tools.validate(call.name, call.input);
  if (!v.ok) {
    return { ok: false, message: clip(`Invalid arguments for "${call.name}":\n${formatIssues(v.issues)}`) };
  }
  const timeout = AbortSignal.timeout(toolTimeoutMs);
  const toolSignal = AbortSignal.any([runSignal, timeout]);
  try {
    const result = await raceAbort(opts.executor.execute({ callId: call.callId, name: call.name, input: v.input }, { signal: toolSignal }), toolSignal);
    if (!result.ok) return { ok: false, message: clip(result.message) };
    return { ok: true, content: result.content };
  } catch (e) {
    if (runSignal.aborted) return { ok: false, message: 'cancelled' };
    if (timeout.aborted) return { ok: false, message: `"${call.name}" timed out after ${toolTimeoutMs} ms` };
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, message: clip(`"${call.name}" failed: ${msg}`) };
  }
}

// Resolves when the work finishes or when the signal fires, whichever is first.
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error('aborted'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

function asLLMError(e: unknown, provider: ProviderId): LLMError {
  if (e instanceof LLMErrorClass) return e;
  const msg = e instanceof Error ? e.message : String(e);
  return new LLMErrorClass('unknown', clip(msg), { provider, retryable: false });
}
