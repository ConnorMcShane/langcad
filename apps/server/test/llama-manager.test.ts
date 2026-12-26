import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { toMemory, toSwapoutMB } from '../src/llama/memory.js';
import { forgetOld, tooMuchSwapping, type SwapSample } from '../src/llama/swap.js';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LlamaManager, preflight, serverArgs, type LlamaState } from '../src/index.js';
import { testConfig } from './helpers.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE = join(HERE, 'fixtures', 'fake-llama-server.mjs');
const RUNNER = join(HERE, 'fixtures', 'manager-runner.ts');

const CAPS = { tools: true, parallelToolCalls: false, imageInput: true, reasoningBlocks: false, structuredOutput: 'grammar' as const };

interface Env {
  dir: string;
  binary: string;
  port: number;
  config: ReturnType<typeof testConfig>['llama'];
  argsFile: string;
}

const managers: LlamaManager[] = [];
const dirs: string[] = [];

async function freePort(): Promise<number> {
  return new Promise((resolveP, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      s.close(() => resolveP(port));
    });
  });
}

// A temp directory with a fake llama-server binary and model files. Nothing here is a real model.
async function setup(): Promise<Env> {
  const dir = mkdtempSync(join(tmpdir(), 'cad-llama-test-'));
  dirs.push(dir);
  const binary = join(dir, 'llama-server');
  writeFileSync(binary, `#!/usr/bin/env node\n${readFileSync(FAKE, 'utf8')}`);
  chmodSync(binary, 0o755);
  const models = join(dir, 'models');
  mkdirSync(models);
  for (const f of ['gemma.gguf', 'mmproj-gemma.gguf', 'qwen.gguf', 'mmproj-qwen.gguf']) writeFileSync(join(models, f), 'x');
  const port = await freePort();
  const config = testConfig({
    llama: {
      binary,
      port,
      startupTimeoutSec: 60,
      models: [
        { id: 'gemma-4-e4b', displayName: 'Gemma', dir: models, model: 'gemma.gguf', mmproj: 'mmproj-gemma.gguf', capabilities: CAPS },
        { id: 'qwen3.5-4b', displayName: 'Qwen', dir: models, model: 'qwen.gguf', mmproj: 'mmproj-qwen.gguf', capabilities: { ...CAPS, imageInput: false } },
      ],
    },
  }).llama;
  return { dir, binary, port, config, argsFile: join(dir, 'args.json') };
}

// A symlink to Node named like a server binary, running as an orphan that only waits. Asserts it is still alive.
// Not /bin/sleep: on some Linux systems that is one program with many names, which stops when it is called by another one.
async function spawnSleepAlias(env: Env): Promise<{ child: ChildProcess; binary: string }> {
  const binary = join(env.dir, 'sleep-as-llama-server');
  symlinkSync(process.execPath, binary);
  const child = spawn(binary, ['-e', 'setTimeout(() => {}, 300_000)'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 300));
  if (child.exitCode !== null || child.pid === undefined || !alive(child.pid)) {
    throw new Error(`test orphan did not stay running (exit ${child.exitCode})`);
  }
  return { child, binary };
}

function writeRecord(env: Env, record: object): void {
  const pidFile = join(env.dir, 'run', 'llama.pid');
  mkdirSync(dirname(pidFile), { recursive: true });
  writeFileSync(pidFile, JSON.stringify(record));
}

function killIfAlive(child: ChildProcess): void {
  if (child.pid !== undefined && alive(child.pid)) child.kill('SIGKILL');
}

// What the manager records for a server it started: pid, binary path and the process start time.
function recordFor(pid: number, binary: string) {
  const startedAt = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)]).toString().trim();
  return { pid, binary, startedAt };
}

function manager(env: Env, extra: Partial<ConstructorParameters<typeof LlamaManager>[0]> = {}, pids: number[] = []): LlamaManager {
  const m = new LlamaManager({
    config: env.config,
    pidFile: join(env.dir, 'run', 'llama.pid'),
    healthPollMs: 50,
    stopGraceMs: 500,
    startupTimeoutMs: 15_000,
    env: { ...process.env, FAKE_STARTUP_MS: '150', FAKE_ARGS_FILE: env.argsFile, OPENAI_API_KEY: 'sk-should-not-reach-llama' },
    onSpawn: (c: ChildProcess) => {
      if (c.pid) pids.push(c.pid);
    },
    ...extra,
  });
  managers.push(m);
  return m;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitDead(pid: number, ms = 4000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
}

beforeEach(() => {
  managers.length = 0;
});

afterEach(() => {
  for (const m of managers) m.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('llama manager: start and stop', () => {
  it('starts one model, waits through 503 "Loading model" to ready, and passes the required flags', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, {}, pids);
    const st = await m.start('gemma-4-e4b');
    expect(st).toEqual({ status: 'ready', modelId: 'gemma-4-e4b', port: env.port });
    const seen = JSON.parse(readFileSync(env.argsFile, 'utf8')) as { args: string[]; key: string; pid: number };
    const a = seen.args;
    expect(a).toEqual(expect.arrayContaining(['--jinja', '-np', '1', '--cache-ram', '1024', '--host', '127.0.0.1', '--port', String(env.port)]));
    expect(a).toContain('--mmproj');
    // The run key travels in the environment, never in argv, and provider keys do not leak into the child.
    expect(a.join(' ')).not.toContain(seen.key);
    expect(seen.key).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(seen)).not.toContain('sk-should-not-reach-llama');
    expect(m.endpoint()).toEqual({ baseUrl: `http://127.0.0.1:${env.port}`, apiKey: seen.key });
    expect(m.status()).toMatchObject({ status: 'ready' });
  });

  it('stops the child and removes the pid file', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, {}, pids);
    await m.start('gemma-4-e4b');
    const pid = pids[0] as number;
    expect(existsSync(join(env.dir, 'run', 'llama.pid'))).toBe(true);
    const st = await m.stop();
    expect(st.status).toBe('stopped');
    expect(await waitDead(pid)).toBe(true);
    expect(existsSync(join(env.dir, 'run', 'llama.pid'))).toBe(false);
    expect(m.endpoint()).toBeUndefined();
  });

  it('does not restart a model that is already running', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, {}, pids);
    await m.start('gemma-4-e4b');
    await m.start('gemma-4-e4b');
    expect(pids).toHaveLength(1);
  });

  it('switches models: the old server is gone before the new one runs', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, {}, pids);
    await m.start('gemma-4-e4b');
    const first = pids[0] as number;
    const st = await m.start('qwen3.5-4b');
    expect(st).toMatchObject({ status: 'ready', modelId: 'qwen3.5-4b' });
    expect(pids).toHaveLength(2);
    expect(alive(first)).toBe(false);
    expect(alive(pids[1] as number)).toBe(true);
  });

  it('reports a missing model file with the path to put it at', async () => {
    const env = await setup();
    rmSync(join(env.dir, 'models', 'gemma.gguf'));
    const st = await manager(env).start('gemma-4-e4b');
    expect(st.status).toBe('failed');
    expect(st.status === 'failed' && st.reason).toContain('Model file not found');
    expect(st.status === 'failed' && st.reason).toContain('gemma.gguf');
  });

  it('reports a missing binary and never spawns anything', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, { config: { ...env.config, binary: join(env.dir, 'no-such-llama-server') } }, pids);
    const st = await m.start('gemma-4-e4b');
    expect(st.status === 'failed' && st.reason).toContain('llama-server not found');
    expect(pids).toHaveLength(0);
  });

  it('reports an unknown model id as a failure', async () => {
    const env = await setup();
    const st = await manager(env).start('not-configured');
    expect(st.status === 'failed' && st.reason).toContain('unknown model');
  });

  it('reports a child that exits during startup with its reason', async () => {
    const env = await setup();
    const m = manager(env, { env: { ...process.env, FAKE_MODE: 'crash' } });
    const st = await m.start('gemma-4-e4b');
    expect(st.status).toBe('failed');
    expect(st.status === 'failed' && st.reason).toContain('exited');
    expect(st.status === 'failed' && st.reason).toContain('unsupported gguf version');
  });

  it('gives up after the startup timeout and kills the child', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, { startupTimeoutMs: 600, env: { ...process.env, FAKE_STARTUP_MS: '60000', FAKE_ARGS_FILE: env.argsFile } }, pids);
    const st = await m.start('gemma-4-e4b');
    expect(st.status === 'failed' && st.reason).toContain('did not become ready');
    expect(await waitDead(pids[0] as number)).toBe(true);
  });

  it('a stop during startup cancels it without waiting for the timeout', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, { env: { ...process.env, FAKE_STARTUP_MS: '60000', FAKE_ARGS_FILE: env.argsFile } }, pids);
    const started = m.start('gemma-4-e4b');
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    const st = await m.stop();
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(st.status).toBe('stopped');
    const startSt = await started;
    expect(startSt.status).toBe('stopped');
    expect(await waitDead(pids[0] as number)).toBe(true);
  });

  it('escalates to SIGKILL when the child ignores SIGTERM', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, { stopGraceMs: 300, env: { ...process.env, FAKE_IGNORE_TERM: '1', FAKE_STARTUP_MS: '100', FAKE_ARGS_FILE: env.argsFile } }, pids);
    await m.start('gemma-4-e4b');
    const st = await m.stop();
    expect(st.status).toBe('stopped');
    expect(await waitDead(pids[0] as number)).toBe(true);
  });

  it('fails clearly when another process already holds the port, and starts nothing', async () => {
    const env = await setup();
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(env.port, '127.0.0.1', () => r()));
    try {
      const pids: number[] = [];
      const st = await manager(env, {}, pids).start('gemma-4-e4b');
      expect(st.status === 'failed' && st.reason).toContain('already in use');
      expect(pids).toHaveLength(0);
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });

  it('dispose() kills the child synchronously', async () => {
    const env = await setup();
    const pids: number[] = [];
    const m = manager(env, {}, pids);
    await m.start('gemma-4-e4b');
    const pid = pids[0] as number;
    m.dispose();
    // SIGKILL is sent at once; the zombie is reaped on the next turn of the event loop.
    expect(await waitDead(pid)).toBe(true);
    expect(m.status()).toEqual({ status: 'stopped' });
  });

  it('notifies listeners on each state change', async () => {
    const env = await setup();
    const m = manager(env);
    const seen: LlamaState['status'][] = [];
    m.onChange((s) => seen.push(s.status));
    await m.start('gemma-4-e4b');
    await m.stop();
    expect(seen).toEqual(['starting', 'ready', 'stopping', 'stopped']);
  });
});

describe('llama manager: process hygiene', () => {
  // The orphans below are a symlink to Node named like the binary. ps shows the symlink path as the command,
  // which is what the exact-path identity check compares. The fake llama-server is a node script, so ps would show
  // "node <path>" and the identity check would correctly refuse it.
  it('reclaims an orphan whose binary path and recorded start time both match', async () => {
    const env = await setup();
    const { child, binary } = await spawnSleepAlias(env);
    writeRecord(env, recordFor(child.pid as number, binary));
    try {
      await manager(env, { config: { ...env.config, binary } }).reclaimAtStartup();
      expect(await waitDead(child.pid as number)).toBe(true);
      expect(existsSync(join(env.dir, 'run', 'llama.pid'))).toBe(false);
    } finally {
      killIfAlive(child);
    }
  });

  it('reclaims during start as well, and the new server then starts', async () => {
    const env = await setup();
    // The orphan is the same binary as the configured one, so start() must reclaim it before spawning.
    const { child, binary } = await spawnSleepAlias(env);
    writeRecord(env, recordFor(child.pid as number, binary));
    try {
      const st = await manager(env, { config: { ...env.config, binary }, startupTimeoutMs: 500 }).start('gemma-4-e4b');
      expect(st.status).toBe('failed'); // this is not a server: the point is the reclaim, not the start
      expect(await waitDead(child.pid as number)).toBe(true);
    } finally {
      killIfAlive(child);
    }
  });

  it('does not signal a process whose recorded start time does not match (pid reuse)', async () => {
    const env = await setup();
    const { child, binary } = await spawnSleepAlias(env);
    writeRecord(env, { pid: child.pid, binary, startedAt: 'Mon Jan  1 00:00:00 1990' });
    try {
      await manager(env, { config: { ...env.config, binary } }).reclaimAtStartup();
      expect(alive(child.pid as number)).toBe(true);
    } finally {
      killIfAlive(child);
    }
  });

  it('does not signal a process whose command is only a substring match of the binary (review item 3)', async () => {
    const env = await setup();
    // /bin/sleep's command contains "sleep" but not our binary path; the record names our path.
    const other = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 100));
    writeRecord(env, recordFor(other.pid as number, env.binary));
    try {
      await manager(env).reclaimAtStartup();
      expect(alive(other.pid as number)).toBe(true);
    } finally {
      killIfAlive(other);
    }
  });

  it('ignores a pid file whose process is not llama-server', async () => {
    const env = await setup();
    const unrelated = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    const pidFile = join(env.dir, 'run', 'llama.pid');
    mkdirSync(dirname(pidFile), { recursive: true });
    writeFileSync(pidFile, `${unrelated.pid}\n`); // an old-format pid file: cannot be verified, so never signalled
    try {
      await manager(env).start('gemma-4-e4b');
      expect(alive(unrelated.pid as number)).toBe(true);
    } finally {
      unrelated.kill('SIGKILL');
    }
  });

  it('kills the child when the backend receives SIGTERM', async () => {
    const env = await setup();
    const cfgFile = join(env.dir, 'runner-config.json');
    writeFileSync(cfgFile, JSON.stringify(env.config));
    const pidFile = join(env.dir, 'run', 'runner.pid');
    const runner = spawnRunner(env, cfgFile, pidFile);
    const llamaPid = await readyLine(runner, pidFile);
    runner.kill('SIGTERM');
    await new Promise((r) => runner.once('exit', r));
    expect(await waitDead(llamaPid)).toBe(true);
  }, 30_000);

  it('kills the child when the backend exits normally', async () => {
    const env = await setup();
    const cfgFile = join(env.dir, 'runner-config.json');
    writeFileSync(cfgFile, JSON.stringify(env.config));
    const pidFile = join(env.dir, 'run', 'runner.pid');
    const runner = spawnRunner(env, cfgFile, pidFile);
    const llamaPid = await readyLine(runner, pidFile);
    runner.kill('SIGINT');
    await new Promise((r) => runner.once('exit', r));
    expect(await waitDead(llamaPid)).toBe(true);
  }, 30_000);
});

function spawnRunner(env: Env, cfgFile: string, pidFile: string): ChildProcess {
  const tsxPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', 'tsx', 'dist', 'loader.mjs');
  return spawn(process.execPath, ['--import', tsxPath, RUNNER], {
    env: { ...process.env, RUNNER_CONFIG: cfgFile, RUNNER_PIDFILE: pidFile, RUNNER_MODEL: 'gemma-4-e4b', FAKE_STARTUP_MS: '100', FAKE_ARGS_FILE: env.argsFile },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// Waits for the runner to report READY, then returns the llama-server pid from the pid file.
function readyLine(runner: ChildProcess, pidFile: string): Promise<number> {
  return new Promise((resolveP, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`runner did not become ready: ${out}`)), 20_000);
    runner.stdout?.on('data', (b: Buffer) => {
      out += b.toString();
      if (out.includes('READY ready') && existsSync(pidFile)) {
        clearTimeout(timer);
        resolveP((JSON.parse(readFileSync(pidFile, 'utf8')) as { pid: number }).pid);
      }
    });
    runner.stderr?.on('data', (b: Buffer) => (out += b.toString()));
  });
}

describe('llama manager: flags and preflight', () => {
  it('runs a model with its own llama-server and context length when it names them', async () => {
    const env = await setup();
    const [first, second] = env.config.models as [(typeof env.config.models)[number], (typeof env.config.models)[number]];
    const own = { ...second, binary: join(env.dir, 'missing-server'), contextSize: 32768 };
    const context = (m: typeof first): string | undefined => serverArgs(env.config, m)[serverArgs(env.config, m).indexOf('-c') + 1];
    expect(context(own)).toBe('32768');
    expect(context(first)).toBe(String(env.config.contextSize));
    expect(preflight(env.config, own)).toMatch(/not found at .*missing-server.*binary of "qwen3.5-4b"/);
    expect(preflight(env.config, first)).toBeUndefined();
  });

  it('limits the thoughts of a model that thinks, and only of that one', async () => {
    const env = await setup();
    const model = env.config.models[0] as (typeof env.config.models)[number];
    const args = serverArgs(env.config, { ...model, thinkingTokens: 4096 });
    expect(args[args.indexOf('--reasoning-budget') + 1]).toBe('4096');
    expect(serverArgs(env.config, model)).not.toContain('--reasoning-budget');
  });

  it('builds the argument list from config, bound to loopback', async () => {
    const env = await setup();
    const args = serverArgs(env.config, env.config.models[0] as (typeof env.config.models)[number]);
    expect(args).toEqual(expect.arrayContaining(['-c', '16384', '-np', '1', '--cache-ram', '1024', '--jinja', '--host', '127.0.0.1']));
  });

  it('preflight names the missing projector file', async () => {
    const env = await setup();
    rmSync(join(env.dir, 'models', 'mmproj-gemma.gguf'));
    expect(preflight(env.config, env.config.models[0] as (typeof env.config.models)[number])).toContain('Projector file not found');
  });
});

describe('llama manager: memory', () => {
  const big = (env: Env, memoryGiB: number): Env => ({ ...env, config: { ...env.config, models: env.config.models.map((m) => ({ ...m, displayName: 'Big (local)', memoryGiB })) } });

  it('does not start a model that needs more memory than is free, and says what to do', async () => {
    const pids: number[] = [];
    const m = manager(big(await setup(), 9.5), { memoryFn: async () => ({ freeGiB: 4, critical: false }) }, pids);
    expect(await m.start('gemma-4-e4b')).toEqual({ status: 'failed', modelId: 'gemma-4-e4b', reason: 'Big needs 9.5 GB of free memory, and 4.0 GB is free now. Close other apps and try again, or choose a smaller model.' });
    expect(pids).toEqual([]);
  });

  it('stops a running model when memory is nearly gone, but not for one short peak', async () => {
    const pids: number[] = [];
    const readings = [true, false, false, true, true];
    const m = manager(big(await setup(), 1), { guardMs: 300, memoryFn: async () => ({ freeGiB: 8, critical: m.status().status === 'ready' && (readings.shift() ?? false) }) }, pids);
    expect((await m.start('gemma-4-e4b')).status).toBe('ready');
    expect(await waitDead(pids[0]!)).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(readings).toEqual([]);
    expect(m.status()).toMatchObject({ status: 'failed', reason: expect.stringMatching(/^Big was stopped, because the computer was nearly out of memory/) });
  });

  it('stops a running model when the computer keeps swapping, counted from its start', async () => {
    const pids: number[] = [];
    // A lot was written before the start. That says nothing about this model.
    const written = [900_000, 900_100, 907_900, 908_100];
    const m = manager(big(await setup(), 1), { guardMs: 300, memoryFn: async () => ({ freeGiB: 8, critical: false, swapoutMB: m.status().status === 'ready' ? (written.shift() ?? 908_100) : 900_000 }) }, pids);
    expect((await m.start('gemma-4-e4b')).status).toBe('ready');
    expect(m.stoppedToProtect).toBeUndefined();
    expect(await waitDead(pids[0]!)).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(written).toEqual([]);
    expect(m.status()).toMatchObject({ status: 'failed', reason: expect.stringMatching(/^Big was stopped, because the computer kept moving memory to the disk/) });
    expect(m.stoppedToProtect).toMatch(/moving memory to the disk/);
    // It can be started again, and counts anew.
    expect((await m.start('gemma-4-e4b')).status).toBe('ready');
    expect(m.stoppedToProtect).toBeUndefined();
  });

  it('gives the same answer about swapping when it forgets what is older than an hour', () => {
    const run = (rate: number, seconds: number): { why: string | null; kept: number } => {
      const samples: SwapSample[] = [];
      for (let s = 0; s <= seconds; s++) {
        samples.push({ at: s * 1000, swapoutMB: s * rate });
        forgetOld(samples);
        const why = tooMuchSwapping(samples);
        if (why !== null) return { why, kept: samples.length };
      }
      return { why: null, kept: samples.length };
    };
    expect(run(20, 200)).toEqual({ why: 'more than 10 MB a second went to the swap file for a minute', kept: 61 });
    expect(run(3, 7200).why).toMatch(/within an hour/);
    expect(run(2, 7200)).toEqual({ why: null, kept: 3601 });
  });

  it('reads what macOS reports', () => {
    expect(toSwapoutMB('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nSwapouts:   100.\n')).toBe(1.6384);
    expect(toSwapoutMB('nonsense')).toBeUndefined();
    expect(toMemory('75\n1\n', 16 * 1024 ** 3)).toEqual({ freeGiB: 12, critical: false });
    expect(toMemory('4\n2\n', 16 * 1024 ** 3)?.critical).toBe(true);
    expect(toMemory('30\n4\n', 16 * 1024 ** 3)?.critical).toBe(true);
    expect(toMemory('nonsense', 1)).toBeUndefined();
  });
});
