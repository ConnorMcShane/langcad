// Claude models through Claude Code, the official command-line program, signed in with the user's own plan (ADR-020).
//
// What this may be used for. `claude -p` is the documented way to use Claude Code from a script, and the plan covers "ordinary,
// individual usage of Claude Code and the Agent SDK" (https://code.claude.com/docs/en/legal-and-compliance). So this runs the program
// as it was installed, with the user's own sign-in, for the user's own measurements. It never reads, stores or passes on the sign-in,
// and it is not part of the app: an app that sends its users' requests through a plan is not allowed. That needs an API key.

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CadWorkbench, MAX_NUDGES } from '@cad/engine';
import type { ModelInfo, Usage } from '../types';
import { LIMITS, PauseRun, type ModelRunner, type TaskInput, type TaskOutcome } from './runner';
import { ToolServer } from './tool-server';

interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
}

/** The parts of the output that are used (https://code.claude.com/docs/en/headless). Unknown lines are ignored. */
type Line =
  | { readonly type: 'system'; readonly subtype: string; readonly model?: string; readonly tools?: readonly string[]; readonly apiKeySource?: string; readonly claude_code_version?: string; readonly mcp_servers?: readonly { readonly name: string; readonly status: string }[] }
  | { readonly type: 'assistant'; readonly message: { readonly id: string; readonly model: string; readonly content: readonly { readonly type: string; readonly text?: string }[] }; readonly error?: string }
  | { readonly type: 'rate_limit_event'; readonly rate_limit_info: { readonly status: string; readonly resetsAt?: number; readonly unifiedWindows?: Readonly<Record<string, { readonly utilization: number; readonly resetsAt: number }>> } }
  | { readonly type: 'result'; readonly subtype: string; readonly is_error: boolean; readonly result?: string; readonly num_turns: number; readonly modelUsage?: Readonly<Record<string, ModelUsage>>; readonly api_error_status?: number | null };

/** Only what the program needs. No API key and no token gets through, so it can only use the sign-in of the user. */
function cleanEnv(): NodeJS.ProcessEnv {
  const keep = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'TERM'];
  return {
    ...Object.fromEntries(keep.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]]))),
    // The CAD tools are in the request from the start, as for every other model.
    ENABLE_TOOL_SEARCH: 'false',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  };
}

export interface ClaudeCodeOptions {
  readonly model: string;
  readonly label: string;
  readonly effort: string;
  /** Stop before the plan is used up further than this (0 to 1), so that the user can go on working. */
  readonly planLimit: number;
}

export class ClaudeCodeRunner implements ModelRunner {
  private readonly tools = new ToolServer();
  private url = '';
  private resolved = '';
  private version = '';
  private used: Record<string, number> = {};
  private child: ChildProcess | null = null;

  constructor(private readonly o: ClaudeCodeOptions) {}

  get info(): ModelInfo {
    return { key: this.o.model, label: this.o.label, provider: 'Claude Code', resolved: this.resolved || this.o.model, where: 'cloud', images: true };
  }

  get config(): Record<string, string> {
    return {
      service: `Claude Code ${this.version} (claude -p), signed in with a Claude plan`,
      model: this.o.model,
      effort: this.o.effort,
      temperature: 'set by the service',
      tools: 'the five CAD tools only; the tools of Claude Code are off',
    };
  }

  async open(): Promise<void> {
    this.url = await this.tools.open();
  }

  async close(): Promise<void> {
    this.child?.kill('SIGTERM');
    await this.tools.close();
  }

  async run(input: TaskInput): Promise<TaskOutcome> {
    for (const [name, share] of Object.entries(this.used)) if (share >= this.o.planLimit) throw new PauseRun(`${Math.round(share * 100)}% of the plan's ${name.replace('_', ' ')} limit is used. The run stops at ${Math.round(this.o.planLimit * 100)}%, so that you can go on working.`);
    // An empty folder, so that no project file or instruction gets into the task.
    const dir = mkdtempSync(join(tmpdir(), 'cad-bench-'));
    const system = join(dir, 'system.txt');
    const servers = join(dir, 'tools.json');
    writeFileSync(system, input.system);
    writeFileSync(servers, JSON.stringify({ mcpServers: { cad: { type: 'http', url: this.url } } }), { mode: 0o600 });
    const args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--model', this.o.model, '--effort', this.o.effort,
      '--system-prompt-file', system,
      '--tools', '', '--strict-mcp-config', '--mcp-config', servers,
      '--allowedTools', CadWorkbench.tools({ recipes: false }).map((t) => `mcp__cad__${t.name}`).join(','), '--permission-mode', 'dontAsk',
      '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
      '--max-turns', String(LIMITS.rounds),
    ];
    const child = spawn(join(homedir(), '.local/bin/claude'), args, { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let errors = '';
    child.stderr.on('data', (b: Buffer) => (errors = (errors + b.toString()).slice(-2000)));
    child.stdin.on('error', () => undefined);
    const exited = new Promise<void>((ok) => child.once('close', () => ok()));
    const send = (text: string, image: TaskInput['image']): void => {
      const content = [...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }] : []), { type: 'text', text }];
      child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
    };
    let end: TaskOutcome['end'] = 'failed';
    let answer = '';
    let rounds = 0;
    let usage: Usage | null = null;
    let error: string | undefined;
    let nudges = MAX_NUDGES;
    let pause: string | undefined;
    let ended = false;
    const finish = (how: TaskOutcome['end']): void => {
      if (ended) return;
      ended = true;
      end = how;
      child.stdin.end();
      if (how !== 'answered') child.kill('SIGINT');
      setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 8000).unref();
    };
    const late = (): void => finish('time');
    input.signal.addEventListener('abort', late, { once: true });
    this.tools.use(input.bench, true, () => finish('stopped'));
    try {
      send(input.prompt, input.image);
      const seen = new Set<string>();
      for await (const raw of createInterface({ input: child.stdout })) {
        let line: Line;
        try {
          line = JSON.parse(raw) as Line;
        } catch {
          continue;
        }
        if (line.type === 'system' && line.subtype === 'init') {
          this.version = line.claude_code_version ?? '';
          this.resolved = line.model ?? '';
          if (line.apiKeySource !== undefined && line.apiKeySource !== 'none') throw new Error(`Claude Code would use an API key (${line.apiKeySource}), and this run is for the plan. Nothing was sent.`);
          const extra = (line.tools ?? []).filter((t) => !t.startsWith('mcp__cad__'));
          if (extra.length > 0) input.recorder.note(`Claude Code also offered: ${extra.join(', ')}`);
          if ((line.tools ?? []).length === extra.length) error = `the CAD tools did not reach the model (${JSON.stringify(line.mcp_servers)})`;
        } else if (line.type === 'assistant') {
          if (!seen.has(line.message.id)) rounds++;
          seen.add(line.message.id);
          this.resolved = line.message.model.startsWith('<') ? this.resolved : line.message.model;
          const said = line.message.content.flatMap((c) => (c.type === 'text' && c.text ? [c.text] : [])).join('\n');
          input.recorder.say(said);
          if (said !== '') answer = said;
        } else if (line.type === 'rate_limit_event') {
          this.used = Object.fromEntries(Object.entries(line.rate_limit_info.unifiedWindows ?? {}).map(([k, w]) => [k, w.utilization]));
          if (line.rate_limit_info.status === 'rejected') pause = `The plan's limit is reached${line.rate_limit_info.resetsAt ? `. It resets at ${new Date(line.rate_limit_info.resetsAt * 1000).toLocaleTimeString()}` : ''}.`;
        } else if (line.type === 'result') {
          const own = line.modelUsage?.[this.resolved] ?? line.modelUsage?.[this.o.model];
          if (own) usage = { input: own.inputTokens + own.cacheReadInputTokens + own.cacheCreationInputTokens, cached: own.cacheReadInputTokens, output: own.outputTokens };
          if (line.subtype === 'error_max_turns') finish('rounds');
          else if (line.is_error) {
            error = line.result ?? line.subtype;
            finish('failed');
          } else {
            // The same rule as in the app: the compiler decides when a part is done.
            const open = input.bench.unfinished ?? input.bench.askOnce();
            if (open !== null && nudges-- > 0) {
              input.recorder.note('It wanted to finish on a version with errors, after a change that was refused, or with a motor that turns nothing. That was sent back.');
              send(open, null);
            } else finish('answered');
          }
        }
      }
      await exited;
    } finally {
      input.signal.removeEventListener('abort', late);
      this.tools.use(null, true, () => undefined);
      child.kill('SIGTERM');
      this.child = null;
      rmSync(dir, { recursive: true, force: true });
    }
    if (pause !== undefined && end === 'failed') throw new PauseRun(pause);
    if (!ended) error ??= `Claude Code ended early. ${errors}`.trim();
    return { end, answer, rounds, usage, ...(error !== undefined ? { error } : {}), contextFull: /prompt is too long|context/i.test(error ?? '') };
  }
}
