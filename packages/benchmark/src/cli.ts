// The benchmark on the command line (ADR-020):
//   npm run bench -- --list                            the models and the tasks
//   npm run bench -- --model haiku                     a whole run
//   npm run bench -- --check claude-haiku-5-5          a new model: all tasks, those on trial, and how it compares
//   npm run bench -- --model qwen3.5-9b --task text-1-wall-bracket,edit-1-bigger-motor
//   npm run bench -- --model haiku --trial             only the tasks on trial
//   npm run bench -- --resume RUN                      go on with a paused run
//   npm run bench -- --recheck RUN                     mark the stored programs again: the marks must come out the same
//   npm run bench -- --remark RUN                      after a fault in a check is mended: mark the stored programs again and keep the new marks
//   npm run bench -- --report RUN|all                  write the report again
//   Options: --note "what changed", --effort medium, --temperature 0.2, --thinking (local models), --plan-limit 0.85

import { createHeadlessEngine } from '@cad/engine/headless';
import { duration, headOf, percent, summarize } from './analysis';
import { CHECK_NOTE, checkReport, claudeLabel, earlier } from './check';
import { Evaluator } from './evaluate';
import { ClaudeCodeRunner } from './run/claude-code';
import { LlamaRunner } from './run/llama';
import { checkOptions } from './run/options';
import type { ModelRunner } from './run/runner';
import { heads, load, save, taskHash, versions } from './run/store';
import { marked, runSuite, systemPrompt } from './run/suite';
import { writeReport } from './run/write-report';
import { ALL_TASKS, TASKS, TRIAL_TASKS } from './tasks';
import type { Run, TaskResult } from './types';

const CLAUDE: Readonly<Record<string, { readonly model: string; readonly label: string }>> = {
  haiku: { model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  sonnet: { model: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
  opus: { model: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
};

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

function runnerFor(name: string): ModelRunner {
  const label = claudeLabel(name);
  // Any other Claude model can be run by its full name, so a new one needs no change here.
  const claude = CLAUDE[name] ?? (label ? { model: name, label } : undefined);
  if (claude) return new ClaudeCodeRunner({ ...claude, effort: option('effort') ?? 'medium', planLimit: Number(option('plan-limit') ?? 0.85) });
  const t = option('temperature');
  return new LlamaRunner({ model: name, limits: null, ...(t !== undefined ? { temperature: Number(t) } : {}), thinking: args.includes('--thinking') });
}

function trial(): typeof TRIAL_TASKS {
  if (TRIAL_TASKS.length === 0) throw new Error('No task is on trial now.');
  return TRIAL_TASKS;
}

/** All tasks and those on trial with one model, and how it compares. Given again, it goes on where it stopped. */
async function check(name: string): Promise<number> {
  const runner = runnerFor(name);
  const engine = createHeadlessEngine();
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  process.once('exit', () => runner instanceof LlamaRunner && runner.dispose());
  await runner.open();
  try {
    const of = { key: runner.info.key, versions: versions(systemPrompt()), config: { effort: runner.config.effort, temperature: runner.config.temperature } };
    const done: Run[] = [];
    for (const tasks of [TASKS, TRIAL_TASKS]) {
      if (tasks.length === 0) continue;
      const before = earlier(heads(), of, tasks.map((t) => t.id));
      const old = before ? load(before.id) : undefined;
      if (old && tasks.every((t) => old.tasks.some((r) => r.taskId === t.id))) {
        done.push(old);
        continue;
      }
      console.log(`${tasks === TASKS ? 'The tasks that count' : 'The tasks on trial'}: ${tasks.length - (old?.tasks.length ?? 0)} to do`);
      const { run, paused } = await runSuite({ runner, engine, tasks, note: CHECK_NOTE, ...(old ? { resume: old } : {}), log: (l) => console.log(l), signal: stop.signal });
      if (run.tasks.length > 0) writeReport(run);
      if (paused) {
        console.log(`\nPAUSED. ${paused} Give the same command again to go on.`);
        return 3;
      }
      done.push(run);
    }
    console.log(`\n${checkReport(headOf(done[0]!), done[1] ? headOf(done[1]) : null, heads())}\n\nThe run is on the Benchmarks page now.`);
    return 0;
  } finally {
    await runner.close();
    await engine.dispose();
  }
}

async function main(): Promise<number> {
  checkOptions(args, ['model', 'task', 'check', 'resume', 'recheck', 'remark', 'report', 'note', 'effort', 'temperature', 'plan-limit'], ['list', 'trial', 'thinking']);
  if (args.includes('--list')) {
    console.log(`Models\n${[...Object.entries(CLAUDE).map(([k, c]) => `  ${k}  ${c.label}, through Claude Code`), ...LlamaRunner.models().map((m) => `  ${m.id}  ${m.label}`)].join('\n')}\n\nTasks\n${ALL_TASKS.map((t) => `  ${t.id}  ${t.title}${t.heldOut ? ' (held out)' : ''}`).join('\n')}`);
    return 0;
  }
  const report = option('report');
  if (report) {
    for (const id of report === 'all' ? heads().map((h) => h.id) : [report]) console.log(writeReport(load(id)));
    return 0;
  }
  const recheck = option('recheck') ?? option('remark');
  if (recheck) {
    const engine = createHeadlessEngine();
    const evaluator = new Evaluator(engine);
    let wrong = 0;
    const run = load(recheck);
    const tasks: TaskResult[] = [];
    for (const r of run.tasks) {
      const task = ALL_TASKS.find((t) => t.id === r.taskId);
      if (!task || taskHash(task) !== r.taskHash || r.status === 'unavailable') {
        tasks.push(r);
        continue;
      }
      const m = await evaluator.mark(task, r.program);
      const same = m.score === r.score && JSON.stringify(m.checks) === JSON.stringify(r.checks);
      if (!same) wrong++;
      tasks.push(same ? r : marked(r, m));
      console.log(`${r.taskId}: ${same ? 'the same marks' : `was ${percent(r.score)}, is ${percent(m.score)}`}`);
    }
    await engine.dispose();
    if (option('remark')) {
      if (wrong > 0) save({ ...run, tasks, summary: summarize(tasks) });
      return 0;
    }
    return wrong === 0 ? 0 : 1;
  }
  const fresh = option('check');
  if (fresh) return check(fresh);
  const resumed = option('resume');
  const old = resumed ? load(resumed) : undefined;
  const name = old?.model.key ?? option('model');
  if (!name) {
    console.error('Usage: npm run bench -- --model haiku | --check MODEL | --list | --resume RUN | --recheck RUN | --report RUN');
    return 2;
  }
  const only = option('task')?.split(',');
  const unknown = only?.find((id) => !ALL_TASKS.some((t) => t.id === id));
  if (unknown) throw new Error(`There is no task '${unknown}'.`);
  const runner = runnerFor(name);
  const engine = createHeadlessEngine();
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  process.once('exit', () => runner instanceof LlamaRunner && runner.dispose());
  await runner.open();
  try {
    const { run, paused } = await runSuite({ runner, engine, tasks: only ? ALL_TASKS.filter((t) => only.includes(t.id)) : args.includes('--trial') ? trial() : TASKS, note: old?.note ?? option('note') ?? '', ...(old ? { resume: old } : {}), log: (l) => console.log(l), signal: stop.signal });
    if (run.tasks.length > 0) {
      const s = run.summary;
      console.log(`\n${run.model.label}: ${percent(s.score)} overall, ${s.all.passed} of ${s.all.total} passed, ${duration(s.ms)}\nReport: ${writeReport(run)}`);
    }
    if (paused) console.log(`\nPAUSED. ${paused}${run.tasks.length > 0 ? ` Go on with: npm run bench -- --resume ${run.id}` : ''}`);
    return paused ? 3 : 0;
  } finally {
    await runner.close();
    await engine.dispose();
  }
}

process.exit(await main().catch((e: unknown) => (console.error(e instanceof Error ? e.message : e), 1)));
