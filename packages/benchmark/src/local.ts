// Compares settings for local models, one after the other, with the computer protected:
//   npm run bench:local -- --list
//   npm run bench:local -- --profile baseline,iq2-cache5            speed, memory and disk, about 2 minutes each
//   npm run bench:local -- --profile baseline --task text-1-wall-bracket,edit-1-bigger-motor --minutes 45 [--thinking] [--temperature 0.6]
//   npm run bench:local -- --profile baseline --long 12000         also reads a long prompt of about that many tokens
//   --room 9.5           waits until so many GB of memory are free before the model starts (10.5)
//   --resume RUN         goes on with a run of CAD tasks
// Results are stored in benchmarks/local-ai/results, and runs of CAD tasks in benchmarks/runs as always.

import { totalmem } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Message } from '@cad/ai';
import { createHeadlessEngine } from '@cad/engine/headless';
import { duration, percent } from './analysis';
import { LlamaRunner, type Timings } from './run/llama';
import { SAFE, sample } from './run/monitor';
import { checkOptions } from './run/options';
import { configFor, LOCAL_RESULTS, profiles } from './run/profiles';
import { folder, load, ROOT } from './run/store';
import { runSuite, systemPrompt } from './run/suite';
import { ALL_TASKS } from './tasks';
import type { Run } from './types';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const user = (text: string): Message => ({ role: 'user', content: [{ type: 'text', text }] });
const perSecond = (n: number, ms: number): number => (ms > 0 ? Math.round((n / ms) * 10_000) / 10 : 0);
const speeds = (t: Timings) => ({ read: t.prompt_n, known: t.cache_n ?? 0, readPerSecond: perSecond(t.prompt_n, t.prompt_ms), written: t.predicted_n, writtenPerSecond: perSecond(t.predicted_n, t.predicted_ms), ...(t.draft_n ? { draftsAccepted: Math.round((100 * (t.draft_n_accepted ?? 0)) / t.draft_n) / 100 } : {}) });

/** A first design, a change to it, and if asked a long prompt: the same words for every profile. */
async function probe(runner: LlamaRunner, timings: readonly Timings[], long: number): Promise<Record<string, unknown>> {
  const system = systemPrompt();
  const first = user('Design an L-shaped wall bracket: base 80 x 60 x 6 mm, upright 50 mm high, two 5 mm holes in each leg. Write only the program, in your reply.');
  const out: Record<string, unknown> = {};
  const step = async (name: string, sys: string, messages: Message[], tokens: number): Promise<string> => {
    const before = timings.length;
    const from = Date.now();
    const r = await runner.reply(sys, messages, tokens);
    await new Promise((d) => setTimeout(d, 50));
    const t = timings[before];
    out[name] = { ...(t ? speeds(t) : {}), ...runner.resources(from), seconds: Math.round((Date.now() - from) / 100) / 10, text: r.text.slice(0, 1200), ...(r.error !== undefined ? { error: r.error } : {}) };
    console.log(`  ${name}: ${t ? `read ${t.prompt_n} at ${speeds(t).readPerSecond}/s, wrote ${t.predicted_n} at ${speeds(t).writtenPerSecond}/s` : (r.error ?? 'no timings')}`);
    return r.text;
  };
  const text = await step('design', system, [first], 256);
  if (text) await step('change', system, [first, { role: 'assistant', content: [{ type: 'text', text }] }, user('Make the base 100 mm long. Write only the line that changes.')], 48);
  if (long > 0) {
    const reference = readFileSync(join(ROOT, 'docs/CAD_LANGUAGE.md'), 'utf8').repeat(4).slice(0, long * 3);
    await step('long', system, [user(`${reference}\n\nIn one sentence: what is this text about?`)], 48);
  }
  return out;
}

/** Waits until other programs leave enough memory for the model, twice in a row. */
async function room(gib: number, signal: AbortSignal): Promise<void> {
  const enough = async (): Promise<boolean> => ((await sample()).free / 100) * (totalmem() / 1024 ** 3) >= gib;
  let said = false;
  for (let good = 0; good < 2 && !signal.aborted; ) {
    good = (await enough()) ? good + 1 : 0;
    if (good === 0 && !said) console.log(`  waiting until ${gib} GB of memory is free`);
    said ||= good === 0;
    if (good < 2) await new Promise((d) => setTimeout(d, 10_000));
  }
}

async function main(): Promise<number> {
  checkOptions(args, ['profile', 'task', 'minutes', 'temperature', 'long', 'room', 'resume', 'note'], ['list', 'thinking']);
  const all = profiles();
  const names = option('profile')?.split(',') ?? [];
  if (args.includes('--list') || names.length === 0) {
    for (const [name, p] of Object.entries(all)) console.log(`${name}\n    ${JSON.stringify(p)}`);
    return names.length === 0 && !args.includes('--list') ? 2 : 0;
  }
  const tasks = option('task')?.split(',').map((id) => {
    const task = ALL_TASKS.find((t) => t.id === id);
    if (!task) throw new Error(`There is no task '${id}'.`);
    return task;
  });
  const temperature = option('temperature');
  const stop = new AbortController();
  mkdirSync(LOCAL_RESULTS, { recursive: true });
  let code = 0;
  for (const name of names) {
    const profile = all[name];
    if (!profile) throw new Error(`There is no profile '${name}'.`);
    if (stop.signal.aborted) break;
    console.log(name);
    const timings: Timings[] = [];
    const runner = new LlamaRunner({ model: name, config: configFor(name, profile), limits: SAFE, onTimings: (t) => timings.push(t), thinking: args.includes('--thinking'), ...(temperature !== undefined ? { temperature: Number(temperature) } : {}) });
    const quit = (): void => (stop.abort(), runner.dispose());
    process.once('SIGINT', quit).once('SIGTERM', quit).once('exit', quit);
    const env = profile.env ?? {};
    Object.assign(process.env, env);
    const at = new Date().toISOString();
    try {
      const from = Date.now();
      const needs = Number(option('room') ?? 10.5);
      await room(needs, stop.signal);
      await runner.open();
      const loadSeconds = Math.round((Date.now() - from) / 1000);
      console.log(`  ready after ${loadSeconds} s, ${runner.resources().lowestFree}% of the memory free at the least`);
      let result: Record<string, unknown>;
      if (tasks) {
        const engine = createHeadlessEngine();
        const old = option('resume');
        const suite = (resume?: Run) => runSuite({ runner, engine, tasks, note: option('note') ?? `Local settings: ${name}`, minutes: Number(option('minutes') ?? 15), log: (l) => console.log(`  ${l}`), signal: stop.signal, ...(resume ? { resume } : {}) });
        let { run, paused } = await suite(old ? load(old) : undefined);
        // Stopped by the watchdog: it goes on once, when there is room. Not more often: the limits count anew from each start.
        for (let again = 0; paused !== null && !stop.signal.aborted && again < 1; again++) {
          console.log(`  paused: ${paused}`);
          await room(needs, stop.signal);
          if (stop.signal.aborted) break;
          await runner.open();
          ({ run, paused } = await suite(run));
        }
        await engine.dispose();
        const sum = (f: (t: Timings) => number): number => timings.reduce((n, t) => n + f(t), 0);
        result = { run: run.id, score: run.summary.score, passed: run.summary.all.passed, total: run.summary.all.total, replies: timings.length, readPerSecond: perSecond(sum((t) => t.prompt_n), sum((t) => t.prompt_ms)), writtenPerSecond: perSecond(sum((t) => t.predicted_n), sum((t) => t.predicted_ms)), read: sum((t) => t.prompt_n), known: sum((t) => t.cache_n ?? 0), written: sum((t) => t.predicted_n), paused };
        if (run.tasks.length > 0) writeFileSync(join(folder(run.id), 'resources.json'), `${JSON.stringify({ profile: name, settings: profile, ...result, resources: runner.resources() }, null, 1)}\n`);
        console.log(`  ${percent(run.summary.score)}, ${run.summary.all.passed} of ${run.summary.all.total} passed, ${duration(run.summary.ms)}, ${result.writtenPerSecond} tokens/s`);
      } else result = await probe(runner, timings, Number(option('long') ?? 0));
      const r = runner.resources();
      console.log(`  memory free ${r.lowestFree}% at the least, swap ${r.swapStartMB} -> ${r.swapPeakMB} MB (${r.swapoutMB} MB of pages swapped out), the disk read ${r.readGB} GB and wrote ${r.writtenMB} MB (all programs)`);
      if (r.stopped !== null) code = 1;
      writeFileSync(join(LOCAL_RESULTS, `${at.slice(0, 19).replace(/[:T]/g, '-')}-${name}.json`), `${JSON.stringify({ profile: name, at, settings: profile, loadSeconds, result, resources: r }, null, 1)}\n`);
    } catch (e) {
      console.log(`  FAILED: ${e instanceof Error ? e.message : String(e)}`);
      code = 1;
    } finally {
      await runner.close();
      for (const k of Object.keys(env)) delete process.env[k];
      process.off('SIGINT', quit).off('SIGTERM', quit).off('exit', quit);
    }
    // The system needs a moment to give the memory back.
    await new Promise((d) => setTimeout(d, 5000));
  }
  return code;
}

process.exit(await main().catch((e: unknown) => (console.error(e instanceof Error ? e.message : e), 1)));
