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
  PendingToolCall,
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
  // After a timeout or cancel, how long to wait for the executor to settle before the run stops.
  // The next call never starts while an earlier executor may still change the model.
  settleGraceMs?: number; // default 10000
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
  // Set when a tool call did not settle. The caller must keep its edit lock until each settled promise resolves.
  pendingTools?: PendingToolCall[];
}

export type AgentEvent =
  | { type: 'step_start'; step: number }
  | { type: 'stream'; event: LLMStreamEvent }
  | { type: 'tool_start'; callId: string; name: string }
  | { type: 'tool_result'; callId: string; name: string; isError: boolean; message?: string }
  | { type: 'done'; result: AgentResult };

const DEFAULT_MAX_STEPS = 8;
const DEFAULT_TOOL_TIMEOUT_MS = 30_000;
const DEFAULT_SETTLE_GRACE_MS = 10_000;
const MAX_TOOL_MESSAGE = 1000;

function clip(s: string): string {
  return s.length > MAX_TOOL_MESSAGE ? `${s.slice(0, MAX_TOOL_MESSAGE)}...` : s;
}

// Runs one agent session. The final event is always 'done'.
export async function* runAgent(opts: AgentOptions): AsyncGenerator<AgentEvent, void> {
  const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
  const toolTimeoutMs = opts.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  const settleGraceMs = opts.settleGraceMs ?? DEFAULT_SETTLE_GRACE_MS;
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
      const res = await runOneCall(call, turn.malformed, opts, signal, toolTimeoutMs, settleGraceMs);
      if (res.kind === 'unsettled') {
        // The executor is still running and may yet change the model. Stop here; do not tell the model the outcome.
        yield finish('error', {
          pendingTools: [{ callId: call.callId, name: call.name, settled: res.settled }],
          error: new LLMErrorClass(
            'tool_unsettled',
            clip(`The tool "${call.name}" did not finish within ${settleGraceMs} ms after its ${toolTimeoutMs} ms timeout. Its outcome is unknown, so the run was stopped before any further tool call.`),
            { provider: opts.provider.id, retryable: false },
          ),
        });
        return;
      }
      if (signal.aborted) {
        yield finish('cancelled');
        return;
      }
      const outcome = res.outcome;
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

type CallResult = { kind: 'outcome'; outcome: CallOutcome } | { kind: 'unsettled'; settled: Promise<void> };

type Settled = { ok: true; value: ToolOutcome } | { ok: false; error: unknown };

async function runOneCall(
  call: Extract<ContentPart, { type: 'tool_call' }>,
  malformed: Map<string, string>,
  opts: AgentOptions,
  runSignal: AbortSignal,
  toolTimeoutMs: number,
  settleGraceMs: number,
): Promise<CallResult> {
  const reject = (message: string): CallResult => ({ kind: 'outcome', outcome: { ok: false, message: clip(message) } });
  const raw = malformed.get(call.callId);
  if (raw !== undefined) {
    return reject(`The arguments for "${call.name}" were not valid JSON. Send a complete JSON object.\nReceived: ${raw.slice(0, 200)}`);
  }
  if (!opts.tools.get(call.name)) {
    return reject(`Unknown tool "${call.name}". Available tools: ${opts.tools.list().map((t) => t.name).join(', ')}`);
  }
  const v = opts.tools.validate(call.name, call.input);
  if (!v.ok) {
    return reject(`Invalid arguments for "${call.name}":\n${formatIssues(v.issues)}`);
  }

  const timeout = AbortSignal.timeout(toolTimeoutMs);
  const toolSignal = AbortSignal.any([runSignal, timeout]);
  // Keep the executor's promise even after we stop waiting for it, so a late result never becomes unhandled.
  const work: Promise<Settled> = Promise.resolve()
    .then(() => opts.executor.execute({ callId: call.callId, name: call.name, input: v.input }, { signal: toolSignal }))
    .then(
      (value): Settled => ({ ok: true, value }),
      (error: unknown): Settled => ({ ok: false, error }),
    );
  const aborted = whenAborted(toolSignal);

  const first = await Promise.race([work, aborted]);
  if (first !== 'aborted') return { kind: 'outcome', outcome: fromSettled(first, call, runSignal, timeout, toolTimeoutMs) };

  // The executor was told to stop. Wait for it to settle before anything else runs.
  const late = await waitWithin(work, settleGraceMs);
  if (late === undefined) return { kind: 'unsettled', settled: work.then(() => undefined) };
  return { kind: 'outcome', outcome: fromSettled(late, call, runSignal, timeout, toolTimeoutMs) };
}

function fromSettled(
  s: Settled,
  call: Extract<ContentPart, { type: 'tool_call' }>,
  runSignal: AbortSignal,
  timeout: AbortSignal,
  toolTimeoutMs: number,
): CallOutcome {
  if (s.ok) {
    // A result that arrives after the timeout is still the real outcome: its effect has happened.
    if (s.value.ok) return { ok: true, content: s.value.content };
    return { ok: false, message: clip(s.value.message) };
  }
  if (runSignal.aborted) return { ok: false, message: 'cancelled' };
  if (timeout.aborted) return { ok: false, message: clip(`"${call.name}" timed out after ${toolTimeoutMs} ms and then failed`) };
  const msg = s.error instanceof Error ? s.error.message : String(s.error);
  return { ok: false, message: clip(`"${call.name}" failed: ${msg}`) };
}

function whenAborted(signal: AbortSignal): Promise<'aborted'> {
  if (signal.aborted) return Promise.resolve('aborted');
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve('aborted'), { once: true }));
}

// Resolves with the value, or undefined if it has not arrived within ms.
function waitWithin<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

function asLLMError(e: unknown, provider: ProviderId): LLMError {
  if (e instanceof LLMErrorClass) return e;
  const msg = e instanceof Error ? e.message : String(e);
  return new LLMErrorClass('unknown', clip(msg), { provider, retryable: false });
}
