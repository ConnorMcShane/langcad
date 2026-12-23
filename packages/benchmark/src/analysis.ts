// Adds up results, ranks models and compares runs. Pure functions over stored data, used by the runner, the report and the page.

import { CATEGORIES, type Category, type FailureKind, type Run, type RunHead, type RunSummary, type Tally, type TaskHead, type TaskResult, type Usage } from './types';

type Counted = Pick<TaskResult, 'category' | 'status' | 'score' | 'completed' | 'heldOut'>;

const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** A task the model cannot take counts as 0: not reading drawings is a real gap. `taken` shows how many it could take. */
export function tally(results: readonly Counted[]): Tally {
  return {
    score: mean(results.map((r) => r.score)),
    taken: results.filter((r) => r.status !== 'unavailable').length,
    total: results.length,
    passed: results.filter((r) => r.status === 'passed').length,
    completed: results.filter((r) => r.completed).length,
  };
}

/** The overall score is the mean of the categories, so a category with more tasks does not weigh more. */
export function summarize(results: readonly TaskResult[]): RunSummary {
  const byCategory: Partial<Record<Category, Tally>> = {};
  for (const c of CATEGORIES) {
    const own = results.filter((r) => r.category === c);
    if (own.length > 0) byCategory[c] = tally(own);
  }
  const failures: Partial<Record<FailureKind, number>> = {};
  const errors: Record<string, number> = {};
  for (const r of results) {
    for (const f of r.failures) failures[f] = (failures[f] ?? 0) + 1;
    for (const [code, n] of Object.entries(r.errors)) errors[code] = (errors[code] ?? 0) + n;
  }
  const open = results.filter((r) => !r.heldOut);
  const heldOut = results.filter((r) => r.heldOut);
  const used = results.flatMap((r) => (r.usage ? [r.usage] : []));
  const usage: Usage | null = used.length === 0 ? null : used.reduce((a, b) => ({ input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output }));
  return {
    score: mean(Object.values(byCategory).map((t) => t.score)),
    byCategory,
    open: open.length > 0 ? tally(open) : null,
    heldOut: heldOut.length > 0 ? tally(heldOut) : null,
    all: tally(results),
    ms: results.reduce((a, r) => a + r.ms, 0),
    usage,
    failures,
    errors,
  };
}

export function headOf(run: Run): RunHead {
  return {
    ...run,
    tasks: run.tasks.map(({ taskId, title, category, level, heldOut, taskHash, status, score, completed, ms, builds, failures, picture }): TaskHead => ({ taskId, title, category, level, heldOut, taskHash, status, score, completed, ms, builds, failures, picture })),
  };
}

export const byTime = (a: { readonly startedAt: string }, b: { readonly startedAt: string }): number => a.startedAt.localeCompare(b.startedAt);

export interface Standing {
  readonly run: RunHead;
  /** The whole run before it of the same model and benchmark version. */
  readonly previous: RunHead | null;
  readonly runs: number;
}

/**
 * The latest whole run of each model, best first. Only runs of the newest benchmark version are ranked: scores of different suites do
 * not compare. The others stay in the history.
 */
export function leaderboard(runs: readonly RunHead[]): { readonly version: string | null; readonly standings: readonly Standing[] } {
  const whole = runs.filter((r) => r.whole).sort(byTime);
  const version = whole.reduce<string | null>((v, r) => (v === null || compareVersions(r.versions.benchmark, v) > 0 ? r.versions.benchmark : v), null);
  const own = new Map<string, RunHead[]>();
  for (const r of whole) if (r.versions.benchmark === version) own.set(r.model.key, [...(own.get(r.model.key) ?? []), r]);
  const standings = [...own.values()].map((list): Standing => ({ run: list.at(-1)!, previous: list.at(-2) ?? null, runs: list.length }));
  standings.sort((a, b) => b.run.summary.score - a.run.summary.score || a.run.summary.ms - b.run.summary.ms);
  return { version, standings };
}

export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

export type Change = 'better' | 'worse' | 'same' | 'added' | 'removed' | 'taskChanged';

export interface TaskChange {
  readonly taskId: string;
  readonly title: string;
  readonly category: Category;
  readonly heldOut: boolean;
  readonly before: TaskHead | null;
  readonly after: TaskHead | null;
  readonly change: Change;
}

/** Scores closer than this are the same. */
const SAME = 0.005;

export function compareRuns(before: RunHead, after: RunHead): readonly TaskChange[] {
  const old = new Map(before.tasks.map((t) => [t.taskId, t]));
  const ids = [...new Set([...before.tasks, ...after.tasks].map((t) => t.taskId))];
  return ids.map((taskId) => {
    const a = old.get(taskId) ?? null;
    const b = after.tasks.find((t) => t.taskId === taskId) ?? null;
    const t = (b ?? a)!;
    const change: Change = a === null ? 'added' : b === null ? 'removed' : a.taskHash !== b.taskHash ? 'taskChanged' : Math.abs(b.score - a.score) < SAME ? 'same' : b.score > a.score ? 'better' : 'worse';
    return { taskId, title: t.title, category: t.category, heldOut: t.heldOut, before: a, after: b, change };
  });
}

export function percent(x: number): string {
  return `${Math.round(x * 100)}%`;
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60 === 0 ? '' : `${s % 60} s`}`.trim() : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function tokens(n: number): string {
  return n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k` : `${(n / 1e6).toFixed(1)}M`;
}
