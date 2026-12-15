// OpenAI Responses API adapter.
// Event names verified from developers.openai.com function-calling and streaming guides (2026-12-14).
// Payload field names other than those named in the guides are unverified: see the fixtures' notes.
import type { ContentPart, FinishReason, LLMRequest, LLMStreamEvent, ToolResultPart } from '../types.js';
import { LLMError } from '../types.js';
import { ArgAccumulator } from '../core.js';

type InputItem = Record<string, unknown>;

function contentToWire(parts: ContentPart[]): InputItem[] {
  const out: InputItem[] = [];
  for (const p of parts) {
    if (p.type === 'text') out.push({ type: 'input_text', text: p.text });
    else if (p.type === 'image') {
      const url = p.source.kind === 'base64' ? `data:${p.source.mediaType};base64,${p.source.data}` : p.source.url;
      out.push({ type: 'input_image', image_url: url });
    }
  }
  return out;
}

// Awkward case: Responses has no tool_result block. Each call is answered by a separate
// function_call_output item, matched by call_id. Tool-call items are separate input items, too.
export function toResponsesBody(req: LLMRequest): Record<string, unknown> {
  const input: InputItem[] = [];
  for (const m of req.messages) {
    if (m.role === 'tool') {
      for (const p of m.content) {
        if (p.type !== 'tool_result') continue;
        const text = p.content.filter((c): c is Extract<ToolResultPart, { type: 'text' }> => c.type === 'text').map((c) => c.text).join('\n');
        input.push({ type: 'function_call_output', call_id: p.callId, output: text });
      }
    } else if (m.role === 'assistant') {
      const texts = m.content.filter((p) => p.type === 'text');
      if (texts.length) input.push({ role: 'assistant', content: texts.map((t) => ({ type: 'output_text', text: (t as { text: string }).text })) });
      for (const p of m.content) {
        if (p.type === 'tool_call') input.push({ type: 'function_call', call_id: p.callId, name: p.name, arguments: JSON.stringify(p.input) });
      }
    } else {
      input.push({ role: 'user', content: contentToWire(m.content) });
    }
  }
  const body: Record<string, unknown> = { model: req.model, input, stream: true };
  if (req.system) body.instructions = req.system;
  if (req.maxOutputTokens !== undefined) body.max_output_tokens = req.maxOutputTokens;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema, strict: t.strict ?? true }));
  }
  if (req.toolChoice) {
    const tc = req.toolChoice;
    body.tool_choice = tc.type === 'tool' ? { type: 'function', name: tc.name } : tc.type;
  }
  if (req.parallelToolCalls !== undefined) body.parallel_tool_calls = req.parallelToolCalls;
  if (req.output?.kind === 'json_schema') {
    body.text = { format: { type: 'json_schema', name: req.output.name, schema: req.output.schema, strict: true } };
  }
  return body;
}

export type ResponsesEvent = { type: string; [k: string]: unknown };

interface FnItem { callId: string; name: string }

export async function* fromResponsesEvents(events: AsyncIterable<ResponsesEvent>, requestId?: string): AsyncGenerator<LLMStreamEvent> {
  const acc = new Map<number, { callId: string; acc: ArgAccumulator }>();
  let sawFunctionCall = false;
  for await (const ev of events) {
    switch (ev.type) {
      case 'response.created':
        yield { type: 'start', model: String((ev.response as { model?: string } | undefined)?.model ?? 'unknown'), requestId };
        break;
      case 'response.output_item.added': {
        const item = ev.item as { type?: string; call_id?: string; name?: string } | undefined;
        if (item?.type === 'function_call' && item.call_id && item.name) {
          const idx = Number(ev.output_index);
          acc.set(idx, { callId: item.call_id, acc: new ArgAccumulator() });
          sawFunctionCall = true;
          yield { type: 'tool_call_start', index: idx, callId: item.call_id, name: (item as FnItem).name };
        }
        break;
      }
      case 'response.output_text.delta':
        yield { type: 'text_delta', index: Number(ev.output_index ?? 0), text: String(ev.delta) };
        break;
      case 'response.function_call_arguments.delta': {
        const idx = Number(ev.output_index);
        const c = acc.get(idx);
        if (c) {
          c.acc.append(String(ev.delta));
          yield { type: 'tool_call_args_delta', index: idx, callId: c.callId, partialJson: String(ev.delta) };
        }
        break;
      }
      case 'response.function_call_arguments.done': {
        const idx = Number(ev.output_index);
        const c = acc.get(idx);
        if (c) yield { type: 'tool_call_end', index: idx, callId: c.callId, args: c.acc.finish() };
        break;
      }
      case 'response.completed':
        yield { type: 'finish', reason: (sawFunctionCall ? 'tool_calls' : 'stop') as FinishReason };
        return;
      case 'response.incomplete': {
        const reason = ((ev.response as { incomplete_details?: { reason?: string } } | undefined)?.incomplete_details?.reason) ?? 'unknown';
        yield { type: 'finish', reason: reason === 'max_output_tokens' ? 'length' : 'stop', rawReason: reason };
        return;
      }
      case 'response.failed':
      case 'error': {
        const msg = String((ev.message as string | undefined) ?? (ev.error as { message?: string } | undefined)?.message ?? 'unknown error');
        yield { type: 'error', error: new LLMError('server', msg, { provider: 'openai', retryable: true, requestId }) };
        return;
      }
      default:
        // Ignored: response.in_progress, output_item.done, content_part.*, refusal and reasoning events.
        break;
    }
  }
}
