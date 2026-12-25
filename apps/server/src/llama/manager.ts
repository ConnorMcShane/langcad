// Starts and stops the local llama-server for one configured model at a time.
//
// States: stopped | starting | ready | failed (with the reason) | stopping.
// Process hygiene: the child is killed on backend exit, SIGINT, SIGTERM and SIGHUP. A pid file records
// the child, so a backend that was killed hard can reclaim its own leftover server on the next start.
// Only processes whose command line names the configured binary are ever signalled.

import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import type { AiConfig, LlamaModelConfig } from '../config.js';
import { BIND_HOST, expandHome } from '../config.js';
import { scrubbedEnv } from '../keys.js';
import { readMemory, type Memory } from './memory.js';
import { forgetOld, tooMuchSwapping, type SwapSample } from './swap.js';
import type { LlamaEndpoint } from '../adapters/llamacpp.js';

export type LlamaState =
  | { status: 'stopped' }
  | { status: 'starting'; modelId: string }
  | { status: 'ready'; modelId: string; port: number }
  | { status: 'failed'; modelId?: string; reason: string }
  | { status: 'stopping'; modelId: string };

export interface LlamaManagerOptions {
  config: AiConfig['llama'];
  pidFile: string;
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  spawnFn?: typeof spawn;
  log?: (line: string) => void;
  healthPollMs?: number;
  stopGraceMs?: number;
  startupTimeoutMs?: number; // overrides llama.startupTimeoutSec; tests only
  /** How much memory is free now, or undefined when the system cannot say. */
  memoryFn?: () => Promise<Memory | undefined>;
  guardMs?: number;
  // Test hook: called with the child process after spawn.
  onSpawn?: (child: ChildProcess) => void;
}

export interface ModelPaths {
  modelPath: string;
  mmprojPath?: string;
}

export function modelPaths(m: LlamaModelConfig): ModelPaths {
  const dir = expandHome(m.dir);
  const out: ModelPaths = { modelPath: join(dir, m.model) };
  if (m.mmproj !== undefined) out.mmprojPath = join(dir, m.mmproj);
  return out;
}

/** The llama-server that runs this model: its own, or the one for all. */
export const binaryOf = (config: AiConfig['llama'], model: LlamaModelConfig): string => model.binary ?? config.binary;

// Returns the first problem with the setup, or undefined when the model can be started.
export function preflight(config: AiConfig['llama'], model: LlamaModelConfig): string | undefined {
  const binary = binaryOf(config, model);
  if (!existsSync(binary)) {
    return `llama-server not found at ${binary}. Install the official llama.cpp release there, or set ${model.binary === undefined ? 'llama.binary' : `binary of "${model.id}"`} in apps/server/ai.config.json.`;
  }
  try {
    accessSync(binary, constants.X_OK);
  } catch {
    return `llama-server at ${binary} is not executable.`;
  }
  const p = modelPaths(model);
  if (!isFile(p.modelPath)) {
    return `Model file not found: ${p.modelPath}. Download it into ${expandHome(model.dir)} or edit the "${model.id}" entry in apps/server/ai.config.json.`;
  }
  if (p.mmprojPath !== undefined && !isFile(p.mmprojPath)) {
    return `Projector file not found: ${p.mmprojPath}. Vision needs it; download it or edit the "${model.id}" entry in apps/server/ai.config.json.`;
  }
  return undefined;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

const ENOUGH_THINKING = '\nThat is enough thinking. I will now act on it with a tool call.\n';

// The arguments the brief requires, plus the loopback bind and a per-run key (sent by env, not argv).
export function serverArgs(config: AiConfig['llama'], model: LlamaModelConfig): string[] {
  const p = modelPaths(model);
  const args = ['-m', p.modelPath];
  if (p.mmprojPath) args.push('--mmproj', p.mmprojPath);
  args.push(
    '--jinja',
    '-c',
    String(model.contextSize ?? config.contextSize),
    '-np',
    String(config.parallel),
    '--cache-ram',
    String(config.cacheRamMiB),
    '--host',
    BIND_HOST,
    '--port',
    String(config.port),
    // Without a limit a model can spend its whole reply on thoughts, and then nothing is built.
    ...(model.thinkingTokens !== undefined ? ['--reasoning-budget', String(model.thinkingTokens), '--reasoning-budget-message', ENOUGH_THINKING] : []),
    ...(model.args ?? []),
  );
  return args;
}

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolveP) => {
    const sock = createServer();
    sock.once('error', () => resolveP(true));
    sock.listen(port, BIND_HOST, () => sock.close(() => resolveP(false)));
  });
}

export class LlamaManager {
  private state: LlamaState = { status: 'stopped' };
  private child: ChildProcess | undefined;
  private key = '';
  private chain: Promise<unknown> = Promise.resolve();
  private stderrTail: string[] = [];
  private cancelRequested = false;
  private listeners = new Set<(s: LlamaState) => void>();
  private readonly fetchFn: typeof fetch;
  private readonly spawnFn: typeof spawn;
  private readonly log: (line: string) => void;
  private readonly env: NodeJS.ProcessEnv;
  private readonly healthPollMs: number;
  private readonly stopGraceMs: number;
  private readonly startupTimeoutMs: number;
  private readonly memoryFn: () => Promise<Memory | undefined>;
  private guard: NodeJS.Timeout | undefined;
  /** Why the memory guard stopped the model. */
  private guardReason: string | undefined;

  constructor(private readonly opts: LlamaManagerOptions) {
    this.fetchFn = opts.fetchFn ?? fetch;
    this.spawnFn = opts.spawnFn ?? spawn;
    this.log = opts.log ?? (() => undefined);
    this.env = opts.env ?? process.env;
    this.healthPollMs = opts.healthPollMs ?? 250;
    this.stopGraceMs = opts.stopGraceMs ?? 5000;
    this.memoryFn = opts.memoryFn ?? readMemory;
    this.startupTimeoutMs = opts.startupTimeoutMs ?? this.opts.config.startupTimeoutSec * 1000;
  }

  // Called once when the backend starts. Stops a llama-server that an earlier, hard-killed backend left behind,
  // so it does not hold the port or memory until the next model start.
  reclaimAtStartup(): Promise<void> {
    return this.serial(() => this.reclaimOrphan());
  }

  /** Why the guard stopped the model, for a computer short of memory or one that swaps too much. */
  get stoppedToProtect(): string | undefined {
    return this.guardReason;
  }

  status(): LlamaState {
    return this.state;
  }

  onChange(fn: (s: LlamaState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Endpoint for the adapter. Only available when the model reports ready.
  endpoint(): LlamaEndpoint | undefined {
    if (this.state.status !== 'ready' || this.key === '') return undefined;
    return { baseUrl: `http://${BIND_HOST}:${this.opts.config.port}`, apiKey: this.key };
  }

  // Lifecycle calls run one at a time, so a start cannot race a stop.
  start(modelId: string): Promise<LlamaState> {
    return this.serial(() => this.startNow(modelId));
  }

  stop(): Promise<LlamaState> {
    // A stop during startup cancels the start at its next poll, so it does not wait for the whole timeout.
    if (this.state.status === "starting") this.cancelRequested = true;
    return this.serial(() => this.stopNow());
  }

  // Synchronous and safe to call from exit handlers. Kills the child with SIGKILL.
  dispose(): void {
    const c = this.child;
    if (c && c.exitCode === null && c.signalCode === null) {
      try {
        c.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
    this.child = undefined;
    this.removePidFile();
    this.setState({ status: 'stopped' });
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private setState(s: LlamaState): void {
    this.state = s;
    for (const fn of this.listeners) fn(s);
  }

  private scrub(text: string): string {
    return this.key ? text.split(this.key).join('[redacted]') : text;
  }

  private async startNow(modelId: string): Promise<LlamaState> {
    const model = this.opts.config.models.find((m) => m.id === modelId);
    if (!model) {
      this.setState({ status: 'failed', modelId, reason: `unknown model "${modelId}"` });
      return this.state;
    }
    if (this.state.status === 'ready' || this.state.status === 'starting') {
      if (this.state.modelId === modelId) return this.state;
      await this.stopNow();
    }
    await this.reclaimOrphan();
    const problem = preflight(this.opts.config, model);
    if (problem) {
      this.setState({ status: 'failed', modelId, reason: problem });
      return this.state;
    }
    const name = plainName(model);
    if (model.memoryGiB !== undefined) {
      const memory = await this.memoryFn();
      if (memory && memory.freeGiB < model.memoryGiB) {
        this.setState({ status: 'failed', modelId, reason: `${name} needs ${model.memoryGiB} GB of free memory, and ${memory.freeGiB.toFixed(1)} GB is free now. Close other apps and try again, or choose a smaller model.` });
        return this.state;
      }
    }
    if (await portInUse(this.opts.config.port)) {
      this.setState({
        status: 'failed',
        modelId,
        reason: `port ${this.opts.config.port} is already in use by another process. Stop it, or change llama.port in apps/server/ai.config.json.`,
      });
      return this.state;
    }

    this.cancelRequested = false;
    this.key = randomBytes(32).toString('hex');
    this.stderrTail = [];
    const args = serverArgs(this.opts.config, model);
    const env = { ...scrubbedEnv(this.env), ...model.env, LLAMA_API_KEY: this.key };
    let child: ChildProcess;
    try {
      child = this.spawnFn(binaryOf(this.opts.config, model), args, { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
    } catch (e) {
      this.setState({ status: 'failed', modelId, reason: `could not start llama-server: ${(e as Error).message}` });
      return this.state;
    }
    this.child = child;
    this.opts.onSpawn?.(child);
    this.watchMemory(child, name);
    this.setState({ status: 'starting', modelId });
    this.log(`llama-server starting for ${modelId} on ${BIND_HOST}:${this.opts.config.port}`);
    await this.writePidFile(child.pid, binaryOf(this.opts.config, model));

    const exited = new Promise<void>((resolveExit) => {
      child.once('exit', (code, signal) => {
        resolveExit();
        if (this.child !== child) return; // an old child, already replaced
        this.child = undefined;
        this.removePidFile();
        this.key = '';
        if (this.guardReason !== undefined) {
          this.setState({ status: 'failed', modelId, reason: this.guardReason });
          return;
        }
        // A requested stop publishes 'stopped' itself, once the process has gone.
        if (this.state.status === 'stopping' || this.state.status === 'stopped') return;
        const last = this.stderrTail.slice(-3).join(' | ');
        const why = `llama-server exited (${signal ? `signal ${signal}` : `code ${code}`})${last ? `: ${last}` : ''}`;
        this.setState({ status: 'failed', modelId, reason: this.scrub(why) });
      });
      child.once('error', (e) => {
        if (this.child === child) {
          this.setState({ status: 'failed', modelId, reason: this.scrub(`llama-server failed: ${e.message}`) });
        }
      });
    });
    child.stdout?.on('data', (b: Buffer) => this.capture(b));
    child.stderr?.on('data', (b: Buffer) => this.capture(b));

    const deadline = Date.now() + this.startupTimeoutMs;
    while (Date.now() < deadline) {
      if (this.cancelRequested) break;
      if (this.state.status !== "starting" || this.child !== child) return this.state;
      if (await this.healthy()) {
        this.setState({ status: 'ready', modelId, port: this.opts.config.port });
        this.log(`llama-server ready for ${modelId}`);
        return this.state;
      }
      await Promise.race([exited, sleep(this.healthPollMs)]);
    }
    if (this.cancelRequested && this.child === child) {
      await this.terminate(child);
      this.child = undefined;
      this.key = "";
      this.removePidFile();
      this.setState({ status: "stopped" });
      return this.state;
    }
    if (this.state.status === "starting" && this.child === child) {
      await this.terminate(child);
      this.setState({
        status: 'failed',
        modelId,
        reason: `llama-server did not become ready within ${this.opts.config.startupTimeoutSec} s. Check the model file and memory.`,
      });
    }
    return this.state;
  }

  private async stopNow(): Promise<LlamaState> {
    const child = this.child;
    if (!child) {
      if (this.state.status !== 'failed') this.setState({ status: 'stopped' });
      return this.state;
    }
    const cur = this.state;
    const modelId = cur.status === 'failed' ? (cur.modelId ?? '') : cur.status === 'stopped' ? '' : cur.modelId;
    this.setState({ status: 'stopping', modelId });
    await this.terminate(child);
    if (this.child === child) this.child = undefined;
    this.key = '';
    this.removePidFile();
    this.setState({ status: 'stopped' });
    this.log(`llama-server stopped (${modelId})`);
    return this.state;
  }

  /** Stops the model when memory is nearly gone, in two readings in a row, so that a short peak does not end a reply. Also when macOS keeps writing memory to the disk. */
  private watchMemory(child: ChildProcess, name: string): void {
    this.guardReason = undefined;
    clearInterval(this.guard);
    let low = 0;
    const swap: SwapSample[] = [];
    const timer = setInterval(() => {
      if (this.child !== child) return clearInterval(timer);
      void this.memoryFn().then((memory) => {
        low = memory?.critical ? low + 1 : 0;
        if (memory?.swapoutMB !== undefined) swap.push({ at: Date.now(), swapoutMB: memory.swapoutMB });
        forgetOld(swap);
        const swapping = tooMuchSwapping(swap);
        if ((low < 2 && swapping === null) || this.child !== child || this.guardReason !== undefined) return;
        clearInterval(timer);
        const why = low >= 2 ? 'the computer was nearly out of memory' : 'the computer kept moving memory to the disk, which slows it down and wears the disk';
        this.guardReason = `${name} was stopped, because ${why}. Close other apps and start it again, or choose a smaller model.`;
        this.log(`llama-server stopped: ${low >= 2 ? 'memory nearly full' : swapping}`);
        // At once: a polite stop can take longer than the memory lasts.
        child.kill('SIGKILL');
      });
    }, this.opts.guardMs ?? 1000);
    timer.unref();
    this.guard = timer;
  }

  // SIGTERM, then SIGKILL after the grace period. Resolves once the process has exited.
  private terminate(child: ChildProcess): Promise<void> {
    return new Promise((resolveP) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolveP();
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, this.stopGraceMs);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolveP();
      });
      child.kill('SIGTERM');
    });
  }

  private async healthy(): Promise<boolean> {
    try {
      const res = await this.fetchFn(`http://${BIND_HOST}:${this.opts.config.port}/health`, { signal: AbortSignal.timeout(2000) });
      return res.status === 200;
    } catch {
      return false;
    }
  }

  private capture(b: Buffer): void {
    for (const line of b.toString('utf8').split(/\r?\n/)) {
      if (line.trim() === '') continue;
      this.stderrTail.push(this.scrub(line.slice(0, 300)));
      if (this.stderrTail.length > 20) this.stderrTail.shift();
    }
  }

  // ---- pid file: lets a restarted backend reclaim a server its last incarnation left behind ----
  // The file records the pid, the absolute binary path and the process start time. A later backend signals the
  // pid only if the live process still has that exact command path and start time, so a reused pid or a
  // user's own llama-server is never touched.

  private async writePidFile(pid: number | undefined, binary: string): Promise<void> {
    if (pid === undefined) return;
    const startedAt = await psField(pid, 'lstart=');
    if (startedAt === '') return; // cannot be identified later, so do not record it
    const record: PidRecord = { pid, binary: resolve(binary), startedAt };
    mkdirSync(dirname(this.opts.pidFile), { recursive: true });
    writeFileSync(this.opts.pidFile, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  }

  private removePidFile(): void {
    rmSync(this.opts.pidFile, { force: true });
  }

  // Stops a server that an earlier, hard-killed backend left behind. Resolves only once it has exited,
  // so the port check that follows is not racing the old process.
  private async reclaimOrphan(): Promise<void> {
    if (!existsSync(this.opts.pidFile)) return;
    const record = readPidRecord(this.opts.pidFile);
    this.removePidFile();
    if (!record || record.pid <= 1 || !isAlive(record.pid)) return;
    // Only a binary that the config names, now or for one of its models.
    const known = [this.opts.config.binary, ...this.opts.config.models.flatMap((m) => m.binary ?? [])].map((b) => resolve(b));
    const { binary } = record;
    const [command, startedAt] = await Promise.all([psField(record.pid, 'command='), psField(record.pid, 'lstart=')]);
    const isOurBinary = known.includes(binary) && (command === binary || command.startsWith(`${binary} `));
    if (!isOurBinary || startedAt !== record.startedAt) {
      this.log(`pid file names pid ${record.pid}, which is not the llama-server it recorded. Left alone.`);
      return;
    }
    this.log(`stopping an orphaned llama-server (pid ${record.pid}) left by an earlier run`);
    try {
      process.kill(record.pid, 'SIGTERM');
    } catch {
      return;
    }
    for (let i = 0; i < 30 && isAlive(record.pid); i++) await sleep(100);
    if (isAlive(record.pid)) {
      try {
        process.kill(record.pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
  }
}

interface PidRecord {
  pid: number;
  binary: string;
  startedAt: string;
}

// Returns a record only if the file has the full shape. An old or damaged file is treated as no record.
function readPidRecord(path: string): PidRecord | undefined {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<PidRecord>;
    if (Number.isInteger(v.pid) && typeof v.binary === 'string' && typeof v.startedAt === 'string' && v.startedAt !== '') {
      return { pid: v.pid as number, binary: v.binary, startedAt: v.startedAt };
    }
  } catch {
    // not JSON
  }
  return undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// One field of ps for one pid, trimmed. Empty when the process is gone.
function psField(pid: number, field: 'command=' | 'lstart='): Promise<string> {
  return new Promise((resolveP) => {
    execFile('/bin/ps', ['-o', field, '-p', String(pid)], (err, stdout) => resolveP(err ? '' : stdout.trim()));
  });
}

/** The display name without its remark, such as "(local)". */
function plainName(m: LlamaModelConfig): string {
  return m.displayName.replace(/\s*\(.*\)\s*$/, '');
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Makes sure the child dies with the backend. Call once, in main().
export function installExitHandlers(manager: LlamaManager, onSignal: (signal: NodeJS.Signals) => void): () => void {
  const onExit = () => manager.dispose();
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const onSig = (sig: NodeJS.Signals) => {
    manager.dispose();
    onSignal(sig);
  };
  const onFatal = (e: unknown) => {
    manager.dispose();
    process.stderr.write(`fatal: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  };
  process.on('exit', onExit);
  process.on('uncaughtException', onFatal);
  process.on('unhandledRejection', onFatal);
  for (const s of signals) process.on(s, onSig);
  return () => {
    process.off('exit', onExit);
    process.off('uncaughtException', onFatal);
    process.off('unhandledRejection', onFatal);
    for (const s of signals) process.off(s, onSig);
  };
}
