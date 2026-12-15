import type {
  ContentPart,
  FinishReason,
  JsonValue,
  LLMCapabilities,
  LLMError,
  LLMRequest,
  LLMResponse,
  LLMStreamEvent,
  Message,
  ParsedArgs,
  ProviderId,
} from './types.js';
import { LLMError as LLMErrorClass } from './types.js';

// Reject a request before any network call if the selected model cannot honour it.
// This is the "clear error when a model lacks a capability" rule from spec 5.5.
export function checkCapabilities(caps: LLMCapabilities, req: LLMRequest, provider: ProviderId): LLMError[] {
  const problems: LLMError[] = [];
  const fail = (msg: string) =>
    problems.push(new LLMErrorClass('unsupported_capability', msg, { provider, retryable: false }));

  const hasImage = req.messages.some((m) => m.content.some((p) => p.type === 'image' || (p.type === 'tool_result' && p.content.some((c) => c.type === 'image'))));
  if (hasImage && !caps.imageInput) fail(`model ${req.model} has no image input`);
  if ((req.tools?.length ?? 0) > 0 && !caps.tools) fail(`model ${req.model} has no tool calling`);
  if (req.parallelToolCalls === true && !caps.parallelToolCalls) fail(`model ${req.model} cannot emit parallel tool calls`);
  if (req.output?.kind === 'json_schema') {
    if (caps.structuredOutput === 'none') fail(`model ${req.model} has no structured output`);
    if ((req.tools?.length ?? 0) > 0 && !caps.structuredOutputWithTools) {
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

// Accumulates partial JSON for one tool call. Parse only when the block closes.
export class ArgAccumulator {
  private buf = '';
  append(fragment: string): void {
    this.buf += fragment;
  }
  finish(): ParsedArgs {
    if (this.buf.trim() === '') return { ok: true, input: {} };
    try {
      return { ok: true, input: JSON.parse(this.buf) as JsonValue };
    } catch (e) {
      return { ok: false, raw: this.buf, reason: (e as Error).message };
    }
  }
}

// Fold a normalised stream into one assistant message. Used by generate() on every adapter,
// so generate() and stream() cannot disagree.
export async function collect(
  model: string,
  events: AsyncIterable<LLMStreamEvent>,
): Promise<LLMResponse> {
  const parts: Array<ContentPart | { type: 'pending'; index: number; callId: string; name: string; acc: ArgAccumulator }> = [];
  const byIndex = new Map<number, number>(); // stream index -> parts position
  let finish: FinishReason = 'stop';
  let usage: LLMResponse['usage'];
  let outModel = model;
  for await (const ev of events) {
    switch (ev.type) {
      case 'start':
        outModel = ev.model;
        break;
      case 'text_delta':
      case 'reasoning_delta': {
        const pos = byIndex.get(ev.index);
        const isText = ev.type === 'text_delta';
        if (pos === undefined) {
          byIndex.set(ev.index, parts.length);
          parts.push(isText ? { type: 'text', text: ev.text } : { type: 'reasoning', text: ev.text });
        } else {
          const p = parts[pos] as ContentPart;
          if (p.type === 'text' || p.type === 'reasoning') p.text += ev.text;
        }
        break;
      }
      case 'tool_call_start':
        byIndex.set(ev.index, parts.length);
        parts.push({ type: 'pending', index: ev.index, callId: ev.callId, name: ev.name, acc: new ArgAccumulator() });
        break;
      case 'tool_call_args_delta': {
        const pos = byIndex.get(ev.index);
        const p = pos === undefined ? undefined : parts[pos];
        if (p && p.type === 'pending') p.acc.append(ev.partialJson);
        break;
      }
      case 'tool_call_end': {
        const pos = byIndex.get(ev.index);
        const p = pos === undefined ? undefined : parts[pos];
        if (p && p.type === 'pending') {
          if (ev.args.ok) {
            parts[pos as number] = { type: 'tool_call', callId: p.callId, name: p.name, input: ev.args.input };
          } else {
            // Keep the raw text visible to the caller instead of dropping the call.
            parts[pos as number] = { type: 'tool_call', callId: p.callId, name: p.name, input: { INVALID_JSON: ev.args.raw } };
          }
        }
        break;
      }
      case 'usage':
        usage = { inputTokens: ev.inputTokens, outputTokens: ev.outputTokens };
        break;
      case 'finish':
        finish = ev.reason;
        break;
      case 'error':
        throw ev.error;
    }
  }
  const content: ContentPart[] = parts.map((p) => {
    if (p.type === 'pending') {
      // Stream ended without tool_call_end: report it as invalid, not silently complete.
      const r = p.acc.finish();
      return { type: 'tool_call', callId: p.callId, name: p.name, input: r.ok ? r.input : { INVALID_JSON: r.raw } };
    }
    return p;
  });
  const message: Message = { role: 'assistant', content };
  return { model: outModel, message, finish, usage };
}
