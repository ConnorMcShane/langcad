// Local models through llama.cpp, with the same adapter and settings as the app's assistant. The benchmark starts a server of its own
// on another port, so it never disturbs the app.

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LLMProvider, Message } from '@cad/ai';
import { CadWorkbench, localTemperature, runDesignLoop, type DesignCall } from '@cad/engine';
import { createLlamaProvider, LlamaManager, loadConfig, type AiConfig } from '@cad/server';
import type { ModelInfo, Usage } from '../types';
import { LIMITS, type ModelRunner, type TaskInput, type TaskOutcome } from './runner';

const PORT = 8282;
/** As in the app (DESIGN_OUTPUT_TOKENS.local). */
const OUTPUT_TOKENS = 4096;

export interface LlamaOptions {
  readonly model: string;
  readonly temperature?: number;
  /** The model thinks before each reply. Its thoughts count towards the longest reply, so that is longer then. */
  readonly thinking?: boolean;
}

export class LlamaRunner implements ModelRunner {
  private readonly llama: AiConfig['llama'];
  private readonly model: AiConfig['llama']['models'][number];
  private readonly manager: LlamaManager;
  private readonly provider: LLMProvider;

  private get longest(): number {
    return this.o.thinking ? 2 * OUTPUT_TOKENS : OUTPUT_TOKENS;
  }

  constructor(private readonly o: LlamaOptions) {
    const config = loadConfig();
    this.llama = { ...config.llama, port: PORT };
    const model = this.llama.models.find((m) => m.id === o.model);
    if (!model) throw new Error(`There is no local model '${o.model}'. There are: ${this.llama.models.map((m) => m.id).join(', ')}.`);
    this.model = model;
    this.appPort = config.llama.port;
    this.manager = new LlamaManager({ config: this.llama, pidFile: join(tmpdir(), 'cad-bench-llama.pid') });
    this.provider = createLlamaProvider({ fetch, endpoint: () => this.manager.endpoint(), models: this.llama.models, contextSize: this.llama.contextSize });
  }
  private readonly appPort: number;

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
      context: `${this.llama.contextSize} tokens`,
      'longest reply': `${this.longest} tokens`,
      thinking: this.o.thinking ? 'on' : 'off',
      temperature: `${this.o.temperature ?? 0}, and higher after a repeated mistake`,
      tools: 'the CAD tools, with at most one recipe in the guide, chosen by the words of the request',
    };
  }

  readonly recipeInGuide = true;

  async open(): Promise<void> {
    // Two models do not fit in the memory of a small computer.
    const busy = await fetch(`http://127.0.0.1:${this.appPort}/health`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
    if (busy) throw new Error('The app has a local model running. Stop it in the assistant first: two models do not fit in memory.');
    const state = await this.manager.start(this.model.id);
    if (state.status !== 'ready') throw new Error(state.status === 'failed' ? state.reason : `the model is ${state.status}`);
  }

  async close(): Promise<void> {
    await this.manager.stop();
  }

  /** For an exit that cannot wait. */
  dispose(): void {
    this.manager.dispose();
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
    return { end: out.end === 'halted' ? 'time' : out.end, answer: out.answer, rounds: out.rounds, usage: known ? (usage as Usage) : null, ...(out.end === 'failed' && error !== undefined ? { error, contextFull } : {}) };
  }
}
