// The loop around a language model that designs a part (ADR-019): it asks, runs the tools the model calls, sends the answers back, and
// decides when the task is over. The app's assistant and the benchmark run this same loop, so a score says something about the app.
// It knows nothing about providers: the caller sends the messages and returns the reply.

import type { ContentPart, JsonValue, Message } from '@cad/ai';
import { programInText, trimTask, type CadWorkbench, type ToolAnswer } from './workbench';

export interface DesignCall {
  readonly name: string;
  readonly input: JsonValue;
  /** Why the arguments could not be read. */
  readonly error?: string;
}

export interface DesignReply {
  /** False when the model service failed or was stopped: the loop ends. */
  readonly ok: boolean;
  readonly text: string;
  readonly calls: ReadonlyMap<string, DesignCall>;
}

export interface DesignLoopOptions {
  readonly messages: readonly Message[];
  /** `repeated` is how often the model has just made the same mistake again: see localTemperature. */
  readonly send: (messages: Message[], round: number, repeated: number) => Promise<DesignReply>;
  /** Opens the workbench, at the first call that needs it. */
  readonly open: () => CadWorkbench;
  readonly images: boolean;
  /** The program of the open part. The model is told it with the request; else a small model forgets to look, and starts a new part. */
  readonly current?: string;
  /** How many of the newest answers stay whole in the conversation. A small context keeps fewer. */
  readonly keep: number;
  readonly maxRounds: number;
  /** False: a build with errors comes without a picture. A local model needs long to read one, and the errors say what is wrong. */
  readonly picturesOfFailed?: boolean;
  /** True ends the loop at once: the user stopped it, or its time is over. */
  readonly halted?: () => boolean;
  /** The text of this reply is not an answer: it was a program, or it stood on top of a build with errors. */
  readonly onWithdrawn?: () => void;
  /** A program written in the reply is built as if write_model had been called. */
  readonly onWritten?: (callId: string) => void;
  readonly onAnswer?: (callId: string, call: DesignCall, answer: ToolAnswer) => void;
  /** The errors were sent back because the model wanted to finish on a failing build. */
  readonly onNudge?: () => void;
}

export interface DesignLoopEnd {
  /** `answered`: the model finished. `stopped`: the workbench ended the task. `failed`: the service did. */
  readonly end: 'answered' | 'stopped' | 'rounds' | 'failed' | 'halted';
  readonly bench: CadWorkbench | null;
  readonly rounds: number;
  /** The text of the last reply. */
  readonly answer: string;
}

/** How often a model that wants to finish on a failing build is sent back. */
export const MAX_NUDGES = 3;
/** A sentence that says a part was changed. Only English is known; for the rest the app says itself what became of the model. */
const CLAIM = /\b(?:done|(?:is|are) now|(?:has|have) been \w+(?:ed|de)|I(?:['\u2019]ve| have)?(?: now| also| just)? (?:made|changed|updated|added|removed|moved|set|increased|reduced|widened|replaced|fixed|corrected|built|created|designed|cut|drilled|rounded))\b/i;
const NEGATED = /\b(?:not|never|nothing|n['\u2019]t)\b/i;

/** Whether an answer says that something was made or changed. */
export function claimsChange(text: string): boolean {
  return text.split(/(?<=[.!?])\s+|\n+/).some((s) => CLAIM.test(s) && !NEGATED.test(s));
}

/** What a model hears that speaks of a change without having made one. */
const NO_CHANGE = 'You called no tool that changes the part, so it is still as it was. If a change was asked for, make it now with edit_model or write_model. If not, answer again, and do not say that something was made or changed.';

/** A stopped task gets this many more calls to say what works. */
export const SPARE_ROUNDS = 2;

/**
 * How freely a local model chooses its words. At 0 it always takes the likeliest, which suits a program, but the same situation then
 * gives the same mistake. After a repeated mistake it chooses more freely, until it does something new. A penalty for repeated words
 * is no help here: a program and an edit must repeat names exactly.
 */
export function localTemperature(repeated: number, base = 0): number {
  return repeated === 0 ? base : Math.min(1, Math.max(base, 0.5 + 0.2 * repeated));
}

/** A longer program would fill a small context: the model reads it with a tool, when it needs it. */
export const LONGEST_OPEN_PART = 8000;

/** The last request, with the open part behind it. Nothing is added when no part is open. */
function withOpenPart(messages: readonly Message[], program: string | undefined): Message[] {
  const last = messages.at(-1);
  if (!program || !/=/.test(program) || program.length > LONGEST_OPEN_PART || last?.role !== 'user') return [...messages];
  const note = `\n\n(A part is open in the app. This is its program. If the request is about it, change it with edit_model and keep the rest. If the request is for another part, use write_model.)\n\n${program.trimEnd()}`;
  return [...messages.slice(0, -1), { ...last, content: [...last.content, { type: 'text', text: note }] }];
}

export async function runDesignLoop(o: DesignLoopOptions): Promise<DesignLoopEnd> {
  let messages: Message[] = withOpenPart(o.messages, o.current);
  let bench: CadWorkbench | null = null;
  let nudges = MAX_NUDGES;
  let spare = SPARE_ROUNDS;
  let doubted = false;
  let told = '';
  const halted = (): boolean => o.halted?.() ?? false;
  for (let round = 0; ; round++) {
    const reply = await o.send(trimTask(messages, o.messages.length, o.keep), round, bench?.sameMistakes ?? 0);
    const done = (end: DesignLoopEnd['end']): DesignLoopEnd => ({ end, bench, rounds: round + 1, answer: reply.text });
    if (halted()) return done('halted');
    if (!reply.ok) return done('failed');
    const calls = new Map(reply.calls);
    let text = reply.text;
    // Some models write the program in the reply instead of calling the tool. It is built all the same. A reply that only repeats the
    // program as it stands is an answer, not a new version.
    const written = calls.size === 0 ? programInText(text) : null;
    if (written !== null && written.trim() !== (bench ??= o.open()).program.trim()) {
      const callId = `text-${round + 1}`;
      calls.set(callId, { name: 'write_model', input: { program: written } });
      text = '';
      o.onWithdrawn?.();
      o.onWritten?.(callId);
    }
    if (calls.size === 0) {
      // The compiler decides when a part is done. The errors go back.
      let open: string | null = bench?.unfinished ?? null;
      // It was told of the change that was not made, and now answers without claiming one: that is what was asked of it.
      if (open !== null && open === told && bench?.incomplete && !claimsChange(text)) open = null;
      // A change that was only spoken of. Once is enough: the sentence may be about something else.
      else if (open === null && !doubted && !bench?.draft && !bench?.stopped && claimsChange(text)) {
        doubted = true;
        open = NO_CHANGE;
      }
      if (open === null && round + 1 < o.maxRounds) open = bench?.askOnce() ?? null;
      told = open ?? '';
      if (open === null || nudges-- <= 0 || round + 1 >= o.maxRounds) return done('answered');
      o.onWithdrawn?.();
      o.onNudge?.();
      messages = [...messages, ...(text ? [{ role: 'assistant' as const, content: [{ type: 'text' as const, text }] }] : []), { role: 'user', content: [{ type: 'text', text: open }] }];
      continue;
    }
    bench ??= o.open();
    const results: ContentPart[] = [];
    for (const [callId, call] of calls) {
      let answer: ToolAnswer;
      if (call.error !== undefined) answer = { ok: false, content: [{ type: 'text', text: `The arguments could not be read: ${call.error}. Send the call again.` }] };
      else {
        try {
          answer = await bench.run(call.name, call.input, o.images);
        } catch (e) {
          answer = { ok: false, content: [{ type: 'text', text: `The tool failed: ${e instanceof Error ? e.message : String(e)}` }] };
        }
      }
      if (halted()) return done('halted');
      o.onAnswer?.(callId, call, answer);
      // A program with errors is a normal answer of the build tool. The text says what is wrong.
      const content = answer.ok || o.picturesOfFailed !== false ? answer.content : answer.content.filter((p) => p.type !== 'image');
      results.push({ type: 'tool_result', callId, content });
    }
    messages = [
      ...messages,
      { role: 'assistant', content: [...(text ? [{ type: 'text' as const, text }] : []), ...[...calls].map(([callId, c]) => ({ type: 'tool_call' as const, callId, name: c.name, input: c.input }))] },
      { role: 'tool', content: results },
    ];
    // A stopped task gets a little room to say what works. Then it ends, whatever the model wants.
    if (bench.stopped !== null && spare-- <= 0) return done('stopped');
    if (round + 1 >= o.maxRounds) return done('rounds');
  }
}
