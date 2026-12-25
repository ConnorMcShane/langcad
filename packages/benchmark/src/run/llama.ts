// Local models through llama.cpp, with the same adapter and settings as the app's assistant. The benchmark starts a server of its own
// on another port, so it never disturbs the app.

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LLMProvider, Message } from '@cad/ai';
import { CadWorkbench, localTemperature, runDesignLoop, type DesignCall } from '@cad/engine';
import { createLlamaProvider, LlamaManager, loadConfig, type AiConfig } from '@cad/server';
import type { ModelInfo, Usage } from '../types';
import { Monitor, type Limits, type Resources } from './monitor';
import { LIMITS, PauseRun, type ModelRunner, type TaskInput, type TaskOutcome } from './runner';

const PORT = 8282;
/** As in the app (DESIGN_OUTPUT_TOKENS.local). */
const OUTPUT_TOKENS = 4096;

export interface LlamaOptions {
  readonly model: string;
  readonly temperature?: number;
  /** The model thinks before each reply. Its thoughts count towards the longest reply, so that is longer then. */
  readonly thinking?: boolean;
  /** Settings to try, in place of the app's config. */
  readonly config?: AiConfig;
  /** Stops the model at these limits, which are stricter than the app's own guard. Null leaves it to that guard: it has no default, so that nobody turns the watchdog off by leaving it out. */
  readonly limits: Limits | null;
  /** Called with the server's own numbers for each reply. */
  readonly onTimings?: (t: Timings) => void;
}

/** What llama-server reports about one reply. */
export interface Timings {
  /** Tokens it had to read, and those it still knew from the reply before. */
  readonly prompt_n: number;
  readonly prompt_ms: number;
  readonly cache_n?: number;
  readonly predicted_n: number;
  readonly predicted_ms: number;
  readonly draft_n?: number;
  readonly draft_n_accepted?: number;
}

/** The last timings in a stream of events. */
export function timingsIn(sse: string): Timings | null {
  let found: Timings | null = null;
  for (const line of sse.split('\n')) {
    if (!line.startsWith('data: {') || !line.includes('"timings"')) continue;
    try {
      found = (JSON.parse(line.slice(6)) as { timings?: Timings }).timings ?? found;
    } catch {
      // Not a whole event.
    }
  }
  return found;
}

export class LlamaRunner implements ModelRunner {
  private readonly llama: AiConfig['llama'];
  private readonly model: AiConfig['llama']['models'][number];
  private readonly manager: LlamaManager;
  private readonly provider: LLMProvider;

  private get longest(): number {
    // A model with its own limit for thoughts gets the room for them from the adapter.
    return this.o.thinking && this.model.thinkingTokens === undefined ? 2 * OUTPUT_TOKENS : OUTPUT_TOKENS;
  }

  constructor(private readonly o: LlamaOptions) {
    const config = o.config ?? loadConfig();
    this.llama = { ...config.llama, port: PORT };
    const model = this.llama.models.find((m) => m.id === o.model);
    if (!model) throw new Error(`There is no local model '${o.model}'. There are: ${this.llama.models.map((m) => m.id).join(', ')}.`);
    this.model = model;
    this.appPort = config.llama.port;
    this.monitor = new Monitor((reason) => {
      console.error(`STOPPED to protect the computer: ${reason}.`);
      this.manager.dispose();
    }, o.limits);
    this.manager = new LlamaManager({ config: this.llama, pidFile: join(tmpdir(), 'cad-bench-llama.pid') });
    this.provider = createLlamaProvider({ fetch: (url, init) => this.fetch(url, init), endpoint: () => this.manager.endpoint(), models: this.llama.models, contextSize: this.llama.contextSize });
  }
  private readonly appPort: number;
  private readonly monitor: Monitor;

  /** Memory and disk since the start of the model, or since a moment. */
  resources(since = 0): Resources {
    return { ...this.monitor.report(since), stopped: this.stopped };
  }

  /** Why the model was stopped, by the watchdog here or by the app's own guard: they look at the same time, so either can be first. */
  private get stopped(): string | null {
    return this.monitor.stopped ?? this.manager.stoppedToProtect ?? null;
  }

  /** Reads the server's timings from a copy of the reply. */
  private async fetch(url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
    const res = await fetch(url, init);
    if (!res.body || !this.o.onTimings || !String(url).endsWith('/chat/completions')) return res;
    const [mine, theirs] = res.body.tee();
    void new Response(mine).text().then((t) => {
      const found = timingsIn(t);
      if (found) this.o.onTimings?.(found);
    }, () => undefined);
    return new Response(theirs, { status: res.status, headers: res.headers });
  }

  static models(): readonly { readonly id: string; readonly label: string }[] {
    return loadConfig().llama.models.map((m) => ({ id: m.id, label: m.displayName }));
  }

  get info(): ModelInfo {
    return { key: this.model.id, label: this.model.displayName.replace(/ \(.*\)$/, ''), provider: 'llama.cpp', resolved: this.model.model, where: 'local', images: this.model.capabilities.imageInput };
  }

  get config(): Record<string, string> {
    return {
      service: 'llama.cpp on this computer',
      model: this.model.model,
      context: `${this.model.contextSize ?? this.llama.contextSize} tokens`,
      'longest reply': `${this.longest} tokens`,
      thinking: this.model.thinkingTokens !== undefined ? `on, at most ${this.model.thinkingTokens} tokens a reply` : this.o.thinking ? 'on' : 'off',
      temperature: `${this.o.temperature ?? 0}, and higher after a repeated mistake`,
      tools: 'the five CAD tools',
    };
  }

  async open(): Promise<void> {
    // Two models do not fit in the memory of a small computer.
    const busy = await fetch(`http://127.0.0.1:${this.appPort}/health`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
    if (busy) throw new Error('The app has a local model running. Stop it in the assistant first: two models do not fit in memory.');
    await this.monitor.start();
    const state = await this.manager.start(this.model.id);
    if (state.status !== 'ready') this.monitor.stop();
    if (state.status !== 'ready') throw new Error(state.status === 'failed' ? state.reason : `the model is ${state.status}`);
  }

  async close(): Promise<void> {
    this.monitor.stop();
    await this.manager.stop();
  }

  /** For an exit that cannot wait. */
  dispose(): void {
    this.monitor.stop();
    this.manager.dispose();
  }

  /** One reply to a fixed conversation, for measuring the speed. */
  async reply(system: string, messages: readonly Message[], maxOutputTokens: number): Promise<{ readonly text: string; readonly error?: string }> {
    let text = '';
    let error: string | undefined;
    for await (const e of this.provider.stream({ model: this.model.id, system, messages: [...messages], maxOutputTokens, thinking: 'off', temperature: 0, tools: [...CadWorkbench.tools({ images: false, recipes: false })], toolChoice: { type: 'none' } })) {
      if (e.type === 'text_delta') text += e.text;
      else if (e.type === 'error') error = e.error.message;
    }
    return { text, ...(error !== undefined ? { error } : {}) };
  }

  async run(input: TaskInput): Promise<TaskOutcome> {
    const usage = { input: 0, cached: 0, output: 0 };
    let error: string | undefined;
    let contextFull = false;
    let known = false;
    const first: Message = { role: 'user', content: [...(input.image ? [{ type: 'image' as const, source: { kind: 'base64' as const, ...input.image } }] : []), { type: 'text', text: input.prompt }] };
    const out = await runDesignLoop({
      messages: [first],
      images: this.info.images,
      current: input.bench.program,
      keep: 1,
      picturesOfFailed: false,
      maxRounds: LIMITS.rounds,
      open: () => input.bench,
      halted: () => input.signal.aborted,
      onNudge: () => input.recorder.note('It wanted to finish on a version with errors. The errors were sent back.'),
      onWritten: () => input.recorder.note('It wrote the program in its reply instead of calling the tool. It was built all the same.'),
      onAnswer: (_id, call) => {
        if (call.error !== undefined) input.recorder.note(`It called ${call.name} with arguments that could not be read: ${call.error}`);
      },
      send: async (messages, _round, repeated) => {
        const calls = new Map<string, DesignCall>();
        const names = new Map<string, string>();
        let text = '';
        let ok = false;
        for await (const e of this.provider.stream({
          model: this.model.id,
          system: input.system,
          messages,
          tools: [...CadWorkbench.tools({ images: this.info.images, recipes: false })],
          maxOutputTokens: this.longest,
          thinking: this.o.thinking ? 'on' : 'off',
          signal: input.signal,
          temperature: localTemperature(repeated, this.o.temperature),
        })) {
          if (e.type === 'text_delta') text += e.text;
          else if (e.type === 'tool_call_start') names.set(e.callId, e.name);
          else if (e.type === 'tool_call_end') calls.set(e.callId, e.args.ok ? { name: names.get(e.callId) ?? '', input: e.args.input } : { name: names.get(e.callId) ?? '', input: {}, error: e.args.reason });
          else if (e.type === 'usage') {
            known = true;
            usage.input += e.inputTokens ?? 0;
            usage.output += e.outputTokens ?? 0;
          } else if (e.type === 'finish') {
            ok = true;
            if (e.reason === 'length') input.recorder.note(`Its reply reached the limit of ${this.longest} tokens and was cut off.`);
          } else if (e.type === 'error') {
            error = e.error.message;
            contextFull = e.error.code === 'context_too_long';
          }
        }
        input.recorder.say(text);
        return { ok, text, calls };
      },
    });
    // The model was taken away. That says nothing about it, so the task is done again later.
    if (this.stopped !== null) throw new PauseRun(`The model was stopped to protect the computer: ${this.stopped.replace(/\.$/, '')}.`);
    return { end: out.end === 'halted' ? 'time' : out.end, answer: out.answer, rounds: out.rounds, usage: known ? (usage as Usage) : null, ...(out.end === 'failed' && error !== undefined ? { error, contextFull } : {}) };
  }
}
