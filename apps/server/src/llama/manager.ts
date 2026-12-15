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
import { basename, dirname, join } from 'node:path';
import type { AiConfig, LlamaModelConfig } from '../config.js';
import { BIND_HOST, expandHome } from '../config.js';
import { scrubbedEnv } from '../keys.js';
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

// Returns the first problem with the setup, or undefined when the model can be started.
export function preflight(config: AiConfig['llama'], model: LlamaModelConfig): string | undefined {
  if (!existsSync(config.binary)) {
    return `llama-server not found at ${config.binary}. Install the official llama.cpp release there, or set llama.binary in apps/server/ai.config.json.`;
  }
  try {
    accessSync(config.binary, constants.X_OK);
  } catch {
    return `llama-server at ${config.binary} is not executable.`;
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

// The arguments the brief requires, plus the loopback bind and a per-run key (sent by env, not argv).
export function serverArgs(config: AiConfig['llama'], model: LlamaModelConfig): string[] {
  const p = modelPaths(model);
  const args = ['-m', p.modelPath];
  if (p.mmprojPath) args.push('--mmproj', p.mmprojPath);
  args.push(
    '--jinja',
    '-c',
    String(config.contextSize),
    '-np',
    String(config.parallel),
    '--cache-ram',
    String(config.cacheRamMiB),
    '--host',
    BIND_HOST,
    '--port',
    String(config.port),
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

  constructor(private readonly opts: LlamaManagerOptions) {
    this.fetchFn = opts.fetchFn ?? fetch;
    this.spawnFn = opts.spawnFn ?? spawn;
    this.log = opts.log ?? (() => undefined);
    this.env = opts.env ?? process.env;
    this.healthPollMs = opts.healthPollMs ?? 250;
    this.stopGraceMs = opts.stopGraceMs ?? 5000;
    this.startupTimeoutMs = opts.startupTimeoutMs ?? this.opts.config.startupTimeoutSec * 1000;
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
    const env = { ...scrubbedEnv(this.env), LLAMA_API_KEY: this.key };
    let child: ChildProcess;
    try {
      child = this.spawnFn(this.opts.config.binary, args, { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
    } catch (e) {
      this.setState({ status: 'failed', modelId, reason: `could not start llama-server: ${(e as Error).message}` });
      return this.state;
    }
    this.child = child;
    this.opts.onSpawn?.(child);
    this.setState({ status: 'starting', modelId });
    this.log(`llama-server starting for ${modelId} on ${BIND_HOST}:${this.opts.config.port}`);
    this.writePidFile(child.pid);

    const exited = new Promise<void>((resolveExit) => {
      child.once('exit', (code, signal) => {
        resolveExit();
        if (this.child !== child) return; // an old child, already replaced
        this.child = undefined;
        this.removePidFile();
        this.key = '';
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

  private writePidFile(pid: number | undefined): void {
    if (pid === undefined) return;
    mkdirSync(dirname(this.opts.pidFile), { recursive: true });
    writeFileSync(this.opts.pidFile, `${pid}\n`, { mode: 0o600 });
  }

  private removePidFile(): void {
    rmSync(this.opts.pidFile, { force: true });
  }

  // Stops a server that an earlier, hard-killed backend left behind. Resolves only once it has exited,
  // so the port check that follows is not racing the old process.
  private async reclaimOrphan(): Promise<void> {
    if (!existsSync(this.opts.pidFile)) return;
    const pid = Number(readFileSync(this.opts.pidFile, 'utf8').trim());
    this.removePidFile();
    if (!Number.isInteger(pid) || pid <= 1 || !isAlive(pid)) return;
    const expected = basename(this.opts.config.binary);
    const command = await psCommand(pid);
    if (!command.includes(expected)) return; // not ours: the pid was reused by something else
    this.log(`stopping an orphaned llama-server (pid ${pid}) left by an earlier run`);
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
    for (let i = 0; i < 30 && isAlive(pid); i++) await sleep(100);
    if (isAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function psCommand(pid: number): Promise<string> {
  return new Promise((resolveP) => {
    execFile('/bin/ps', ['-o', 'command=', '-p', String(pid)], (err, stdout) => resolveP(err ? '' : stdout));
  });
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
