// Shared stream logic. generate() and the agent loop both fold the same event stream through
// StreamAccumulator, so they cannot disagree about what the model said.

import type {
  ContentPart,
  FinishReason,
  JsonValue,
  LLMCapabilities,
  LLMRequest,
  LLMResponse,
  LLMStreamEvent,
  Message,
  ProviderId,
} from './types.js';
import { LLMError } from './types.js';

// Accumulates raw argument fragments for one tool call. Parsed only when its block closes.
export class ArgAccumulator {
  private buf = '';
  append(fragment: string): void {
    this.buf += fragment;
  }
  raw(): string {
    return this.buf;
  }
  finish(): { ok: true; input: JsonValue } | { ok: false; raw: string; reason: string } {
    if (this.buf.trim() === '') return { ok: true, input: {} };
    try {
      return { ok: true, input: JSON.parse(this.buf) as JsonValue };
    } catch (e) {
      return { ok: false, raw: this.buf, reason: (e as Error).message };
    }
  }
}

type Slot =
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string; signature?: string; provider?: ProviderId }
  | { kind: 'call'; callId: string; name: string; acc: ArgAccumulator; done: false }
  | { kind: 'call-done'; callId: string; name: string; input: JsonValue };

export interface AccumulatedMessage {
  model: string;
  message: Message;
  finish: FinishReason;
  finishRaw?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  // Tool calls whose arguments were not valid JSON, keyed by callId, with the raw text.
  malformed: Map<string, string>;
}

// Folds events into one assistant message. push() rethrows a stream error event as an LLMError.
export class StreamAccumulator {
  private slots: Slot[] = [];
  private byIndex = new Map<number, number>();
  private finish: FinishReason | undefined;
  private finishRaw: string | undefined;
  private usage: AccumulatedMessage['usage'];
  private model: string;
  readonly malformed = new Map<string, string>();

  constructor(model: string) {
    this.model = model;
  }

  push(ev: LLMStreamEvent): void {
    switch (ev.type) {
      case 'start':
        this.model = ev.model;
        return;
      case 'text_delta':
      case 'reasoning_delta': {
        const pos = this.byIndex.get(ev.index);
        if (pos === undefined) {
          this.byIndex.set(ev.index, this.slots.length);
          this.slots.push(ev.type === 'text_delta' ? { kind: 'text', text: ev.text } : { kind: 'reasoning', text: ev.text });
        } else {
          const s = this.slots[pos];
          if (s && (s.kind === 'text' || s.kind === 'reasoning')) s.text += ev.text;
        }
        return;
      }
      case 'tool_call_start':
        this.byIndex.set(ev.index, this.slots.length);
        this.slots.push({ kind: 'call', callId: ev.callId, name: ev.name, acc: new ArgAccumulator(), done: false });
        return;
      case 'tool_call_args_delta': {
        const s = this.callSlot(ev.index);
        if (s) s.acc.append(ev.partialJson);
        return;
      }
      case 'tool_call_end': {
        const s = this.callSlot(ev.index);
        if (!s) return;
        if (ev.args.ok) {
          this.slots[this.byIndex.get(ev.index) as number] = { kind: 'call-done', callId: s.callId, name: s.name, input: ev.args.input };
        } else {
          this.markMalformed(ev.index, ev.args.raw);
        }
        return;
      }
      case 'reasoning_signature': {
        const pos = this.byIndex.get(ev.index);
        const s = pos === undefined ? undefined : this.slots[pos];
        if (s && s.kind === 'reasoning') {
          s.signature = ev.signature;
          if (ev.provider !== undefined) s.provider = ev.provider;
        }
        return;
      }
      case 'notice':
        return;
      case 'usage':
        this.usage = { inputTokens: ev.inputTokens, outputTokens: ev.outputTokens };
        return;
      case 'finish':
        this.finish = ev.reason;
        this.finishRaw = ev.rawReason;
        return;
      case 'error':
        throw ev.error;
    }
  }

  private callSlot(index: number): Extract<Slot, { kind: 'call' }> | undefined {
    const pos = this.byIndex.get(index);
    const s = pos === undefined ? undefined : this.slots[pos];
    return s && s.kind === 'call' ? s : undefined;
  }

  private markMalformed(index: number, raw: string): void {
    const s = this.callSlot(index);
    if (!s) return;
    this.malformed.set(s.callId, raw);
    this.slots[this.byIndex.get(index) as number] = { kind: 'call-done', callId: s.callId, name: s.name, input: { INVALID_JSON: raw } };
  }

  // Ends the message. A stream that closed before a finish event is a dropped connection, not a success.
  result(): AccumulatedMessage {
    if (this.finish === undefined) {
      throw new LLMError('connection', 'the stream ended before the model finished', {
        provider: 'agent',
        retryable: true,
      });
    }
    // Calls still open at the finish event have no complete arguments. Report them as malformed.
    for (const s of this.slots) {
      if (s.kind === 'call') {
        const r = s.acc.finish();
        if (r.ok) this.malformed.delete(s.callId);
        else this.malformed.set(s.callId, r.raw);
      }
    }
    const content: ContentPart[] = this.slots.map((s): ContentPart => {
      switch (s.kind) {
        case 'text':
          return { type: 'text', text: s.text };
        case 'reasoning': {
          const part: ContentPart = { type: 'reasoning', text: s.text };
          if (s.signature !== undefined) part.signature = s.signature;
          if (s.provider !== undefined) part.provider = s.provider;
          return part;
        }
        case 'call-done':
          return { type: 'tool_call', callId: s.callId, name: s.name, input: s.input };
        case 'call': {
          const r = s.acc.finish();
          return { type: 'tool_call', callId: s.callId, name: s.name, input: r.ok ? r.input : { INVALID_JSON: r.raw } };
        }
      }
    });
    const out: AccumulatedMessage = {
      model: this.model,
      message: { role: 'assistant', content },
      finish: this.finish,
      malformed: new Map(this.malformed),
    };
    if (this.finishRaw !== undefined) out.finishRaw = this.finishRaw;
    if (this.usage !== undefined) out.usage = this.usage;
    return out;
  }
}

// Folds a whole stream into one response. Used by every provider's generate().
export async function collect(model: string, events: AsyncIterable<LLMStreamEvent>): Promise<LLMResponse> {
  const acc = new StreamAccumulator(model);
  for await (const ev of events) acc.push(ev);
  const r = acc.result();
  const res: LLMResponse = { model: r.model, message: r.message, finish: r.finish };
  if (r.usage !== undefined) res.usage = r.usage;
  return res;
}

// Rejects a request before any network call when the model cannot honour it (spec 5.5 rule).
export function checkCapabilities(caps: LLMCapabilities, req: LLMRequest, provider: ProviderId): LLMError[] {
  const problems: LLMError[] = [];
  const fail = (msg: string) =>
    problems.push(new LLMError('unsupported_capability', msg, { provider, retryable: false }));

  const hasImage = req.messages.some((m) =>
    m.content.some((p) => p.type === 'image' || (p.type === 'tool_result' && p.content.some((c) => c.type === 'image'))),
  );
  if (hasImage && !caps.imageInput) fail(`model ${req.model} has no image input`);
  const hasTools = (req.tools?.length ?? 0) > 0;
  if (hasTools && !caps.tools) fail(`model ${req.model} has no tool calling`);
  if (req.parallelToolCalls === true && !caps.parallelToolCalls) fail(`model ${req.model} cannot emit parallel tool calls`);
  if (req.output?.kind === 'json_schema') {
    if (caps.structuredOutput === 'none') fail(`model ${req.model} has no structured output`);
    if (hasTools && !caps.structuredOutputWithTools) {
      fail(`model ${req.model} cannot combine a JSON schema constraint with tools in one request`);
    }
  }
  if (req.toolChoice) {
    const t = req.toolChoice.type;
    const supported =
      t === 'auto' ? caps.toolChoice.auto : t === 'none' ? caps.toolChoice.none : t === 'required' ? caps.toolChoice.required : caps.toolChoice.named;
    if (!supported) fail(`model ${req.model} does not support tool_choice ${t}`);
  }
  return problems;
}
