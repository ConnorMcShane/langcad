// Runs tasks with one model and stores what happened. Each task starts from nothing: a new workbench, a new conversation.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME } from '@cad/config';
import { buildProgram, CadWorkbench, designInstructions, renderPng, type RenderOptions } from '@cad/engine';
import type { HeadlessEngine } from '@cad/engine/headless';
import { summarize } from '../analysis';
import { Evaluator, type Marks } from '../evaluate';
import type { Task } from '../task';
import { TASKS } from '../tasks';
import type { FailureKind, Run, TaskResult } from '../types';
import { Recorder } from './recorder';
import { LIMITS, PauseRun, type ModelRunner, type TaskOutcome } from './runner';
import { drawing, folder, REFERENCES, save, taskHash, versions } from './store';

/** What every model is told, as in the app: the guide, and the one recipe that the request asks for. */
export function systemPrompt(request = ''): string {
  return `You are the assistant in ${PRODUCT_NAME}, a parametric CAD app.\n\n${designInstructions({ request })}`;
}

const SHEET: RenderOptions = { views: ['iso', 'front', 'top', 'right'] };

async function picture(engine: HeadlessEngine, program: string): Promise<Uint8Array | null> {
  return renderPng([...(await buildProgram(engine, program)).meshes.values()], SHEET);
}

/** Why it lost marks. Every reason is a fact from the record: nothing is guessed. */
export function reasons(o: TaskOutcome, bench: Pick<CadWorkbench, 'draft' | 'lastGood' | 'stopped' | 'buildCount'>, m: Marks): FailureKind[] {
  const out: FailureKind[] = [];
  const failed = m.checks.filter((c) => !c.pass);
  if (o.contextFull) out.push('contextFull');
  else if (o.end === 'failed') out.push('providerError');
  if (o.end === 'time') out.push('outOfTime');
  if (o.end === 'rounds') out.push('outOfRounds');
  if (bench.stopped !== null) out.push(bench.stopped.includes('builds') ? 'outOfBuilds' : 'stuck');
  if (bench.draft === null) return [...out, 'noProgram'];
  if (bench.lastGood === null) return [...out, 'neverBuilt'];
  if (!bench.draft.ok) out.push('lastBuildFailed');
  if (failed.length === 0) return out;
  if (m.turned) out.push('wrongWayRound');
  out.push(...new Set(failed.map((c) => c.group)));
  if (o.end === 'answered' && bench.stopped === null) out.push('falseClaim');
  return out;
}

const statusOf = (score: number): TaskResult['status'] => (score >= 1 ? 'passed' : score > 0 ? 'partial' : 'failed');

/** A stored result with the marks its program gets now. What happened in the run itself stays as it was. */
export function marked(r: TaskResult, m: Marks): TaskResult {
  const failed = m.checks.filter((c) => !c.pass);
  const byMarks = new Set<FailureKind>(['wrongWayRound', 'falseClaim', ...m.checks.map((c) => c.group)]);
  const claimed = r.failures.includes('falseClaim') || (r.score >= 1 && r.end === 'answered');
  const why: FailureKind[] = [...r.failures.filter((f) => !byMarks.has(f)), ...(failed.length > 0 && m.turned ? ['wrongWayRound' as const] : []), ...new Set(failed.map((c) => c.group)), ...(failed.length > 0 && claimed ? ['falseClaim' as const] : [])];
  return { ...r, status: statusOf(m.score), score: m.score, checks: m.checks, overlap: m.overlap, failures: why };
}

export interface SuiteOptions {
  readonly runner: ModelRunner;
  readonly engine: HeadlessEngine;
  readonly tasks: readonly Task[];
  readonly note: string;
  /** A run that was paused: its finished tasks are kept. */
  readonly resume?: Run;
  /** Another time limit for each task. A run with one is not compared with the others: its config says so. */
  readonly minutes?: number;
  readonly log: (line: string) => void;
  readonly signal: AbortSignal;
}

export async function runSuite(o: SuiteOptions): Promise<{ readonly run: Run; readonly paused: string | null }> {
  const { runner, engine } = o;
  const evaluator = new Evaluator(engine);
  const system = systemPrompt();
  const startedAt = o.resume?.startedAt ?? new Date().toISOString();
  const id = o.resume?.id ?? `${startedAt.slice(0, 19).replace(/[:T]/g, '-')}-${runner.info.key}`;
  const now = versions(system);
  if (o.resume && (o.resume.versions.guide !== now.guide || o.resume.versions.benchmark !== now.benchmark || o.resume.versions.language !== now.language)) throw new Error('The guide, the language or the benchmark changed since this run was paused, so the two halves would not belong together. Start a new run.');
  const results: TaskResult[] = [...(o.resume?.tasks ?? [])];
  let paused: string | null = null;
  const record = (): Run => ({
    schema: 1,
    id,
    startedAt,
    finishedAt: new Date().toISOString(),
    note: o.note,
    model: runner.info,
    config: { ...runner.config, guide: 'the short guide, and the full reference as a tool', 'builds for a task': '14', 'steps for a task': String(LIMITS.rounds), 'time for a task': `${o.minutes ?? LIMITS.minutes} min` },
    versions: o.resume?.versions ?? now,
    whole: TASKS.every((t) => results.some((r) => r.taskId === t.id)),
    summary: summarize(results),
    tasks: results,
  });
  mkdirSync(REFERENCES, { recursive: true });
  for (const task of o.tasks) {
    if (results.some((r) => r.taskId === task.id)) continue;
    if (o.signal.aborted) {
      paused = 'It was stopped by hand.';
      break;
    }
    const reference = join(REFERENCES, `${taskHash(task)}.png`);
    if (!existsSync(reference)) writeFileSync(reference, (await picture(engine, task.reference))!);
    const base = { taskId: task.id, title: task.title, category: task.category, level: task.level, heldOut: task.heldOut ?? false, taskHash: taskHash(task), prompt: task.prompt, drawing: task.drawing ?? null, start: task.start ?? null };
    if (task.drawing && !runner.info.images) {
      results.push({ ...base, status: 'unavailable', unavailable: 'This model cannot read pictures in this setup.', score: 0, completed: false, checks: [], overlap: null, program: null, end: 'unavailable', answer: '', failures: [], errors: {}, builds: 0, rounds: 0, ms: 0, usage: null, steps: [], picture: null });
      o.log(`${task.id}: cannot read pictures`);
      save(record());
      continue;
    }
    const recorder = new Recorder();
    const bench = new CadWorkbench({
      source: () => task.start ?? '',
      build: async (source) => {
        const built = await buildProgram(engine, source);
        recorder.built(built);
        return built;
      },
    });
    recorder.watch(bench);
    const from = Date.now();
    const signal = AbortSignal.any([o.signal, AbortSignal.timeout((o.minutes ?? LIMITS.minutes) * 60_000)]);
    let outcome: TaskOutcome;
    try {
      outcome = await runner.run({ system: systemPrompt(task.prompt), prompt: task.prompt, image: task.drawing ? { mediaType: 'image/png', data: drawing(task.drawing).toString('base64') } : null, bench, recorder, signal });
    } catch (e) {
      if (!(e instanceof PauseRun)) throw e;
      paused = e.message;
      break;
    }
    if (o.signal.aborted) {
      paused = 'It was stopped by hand.';
      break;
    }
    // A wrong name or no access fails every task in the same way. That says nothing about the model, so it is no run.
    if (outcome.end === 'failed' && bench.buildCount === 0 && results.every((r) => r.status === 'unavailable')) throw new Error(`${runner.info.label} gave no answer to the first task, so nothing was measured. ${outcome.error ?? ''}`.trim());
    const ms = Date.now() - from;
    // The last version that built is what the app would give the user.
    const program = bench.lastGood;
    const marks = await evaluator.mark(task, program);
    const png = program === null ? null : await picture(engine, program);
    mkdirSync(folder(id), { recursive: true });
    if (png) writeFileSync(join(folder(id), `${task.id}.png`), png);
    if (outcome.error) recorder.note(outcome.error);
    const result: TaskResult = {
      ...base,
      status: statusOf(marks.score),
      score: marks.score,
      completed: program !== null,
      checks: marks.checks,
      overlap: marks.overlap,
      program,
      end: outcome.end,
      answer: outcome.answer,
      failures: reasons(outcome, bench, marks),
      errors: recorder.errors,
      builds: bench.buildCount,
      rounds: outcome.rounds,
      ms,
      usage: outcome.usage,
      steps: recorder.steps,
      picture: png ? `${task.id}.png` : null,
    };
    results.push(result);
    // Held-out tasks show their score here and no more, so that nobody tunes to them by accident.
    o.log(`${task.id}: ${Math.round(result.score * 100)}%, ${Math.round(ms / 1000)} s, ${result.builds} builds${task.heldOut ? ' (held out)' : result.failures.length > 0 ? `, ${result.failures.join(', ')}; failed: ${marks.checks.filter((c) => !c.pass).map((c) => c.id).join(', ') || 'none'}` : ''}`);
    save(record());
  }
  const run = record();
  if (results.length > 0) save(run);
  return { run, paused };
}
