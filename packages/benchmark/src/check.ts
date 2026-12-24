// The check of a newly released model: which stored run to go on with, and what the results say next to the other models.
// Pure functions over stored data. Tasks that are held out are counted, never named.

import { compareRuns, duration, leaderboard, percent, tokens } from './analysis';
import type { RunHead, TaskHead, Versions } from './types';

export const CHECK_NOTE = 'New model check';

/** The name to show for a Claude model of any version: claude-haiku-5-5 is Claude Haiku 5.5. Null for another kind of model. */
export function claudeLabel(id: string): string | null {
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)*?)(?:-\d{8})?$/.exec(id);
  return m ? `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]!.replaceAll('-', '.')}` : null;
}

export interface CheckOf {
  readonly key: string;
  readonly versions: Pick<Versions, 'benchmark' | 'language' | 'guide'>;
  /** Settings that must be the same, such as the effort. */
  readonly config: Readonly<Record<string, string | undefined>>;
}

/** The latest run of an earlier check of this model that has only tasks of this list, under the same guide and settings. */
export function earlier(runs: readonly RunHead[], of: CheckOf, tasks: readonly string[]): RunHead | null {
  const same = runs.filter((r) =>
    r.model.key === of.key && r.note === CHECK_NOTE && r.tasks.length > 0 && r.tasks.every((t) => tasks.includes(t.taskId))
    && r.versions.benchmark === of.versions.benchmark && r.versions.language === of.versions.language && r.versions.guide === of.versions.guide
    && Object.entries(of.config).every(([k, v]) => v === undefined || r.config[k] === v));
  return same.sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1) ?? null;
}

const firstTime = (tasks: readonly TaskHead[]): number => tasks.filter((t) => t.status === 'passed' && t.builds === 1).length;

/** What the check says, in lines to read. `trial` is the run of the tasks that count in no score. */
export function checkReport(run: RunHead, trial: RunHead | null, runs: readonly RunHead[]): string {
  const { standings } = leaderboard([...runs.filter((r) => r.id !== run.id), run]);
  const others = standings.map((s) => s.run).filter((r) => r.model.key !== run.model.key);
  const row = (r: RunHead): string[] => [r.model.label, percent(r.summary.score), `${r.summary.all.passed} of ${r.summary.all.total}`, String(firstTime(r.tasks)), r.summary.heldOut ? percent(r.summary.heldOut.score) : '-', duration(r.summary.ms), r.summary.usage ? tokens(r.summary.usage.output) : '-', r.versions.language];
  const rows = [['Model', 'Overall', 'Passed', 'First time', 'Held out', 'Time', 'Written', 'Language'], ...standings.map((s) => row(s.run))];
  const wide = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  const lines = [`${run.model.label}: place ${standings.findIndex((s) => s.run.id === run.id) + 1} of ${standings.length}`, '', ...rows.map((r) => r.map((c, i) => c.padEnd(wide[i]!)).join('  ').trimEnd())];
  const best = others[0];
  if (best) {
    const open = compareRuns(best, run).filter((c) => !c.heldOut);
    const named = (change: 'better' | 'worse'): string => open.filter((c) => c.change === change).map((c) => `${c.taskId} (${percent(c.before!.score)} to ${percent(c.after!.score)})`).join(', ') || 'none';
    lines.push('', `Next to ${best.model.label}, the open tasks only`, `  better: ${named('better')}`, `  worse: ${named('worse')}`);
  }
  if (!best) lines.push('', `No other model has a whole run of benchmark ${run.versions.benchmark} yet, so there is nothing to compare with.`);
  if (others.some((r) => r.versions.language !== run.versions.language || r.versions.guide !== run.versions.guide)) lines.push('', 'Some of the other runs had an older language or guide, so a small gap says little. Run those models again for a fair comparison.');
  const errors = Object.entries(run.summary.errors).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (errors.length > 0) lines.push('', `Errors it made most in the language: ${errors.map(([code, n]) => `${code} ${n}`).join(', ')}`);
  if (trial) lines.push('', `Tasks on trial: ${percent(trial.summary.score)}, ${trial.summary.all.passed} of ${trial.summary.all.total} passed. They count in no score.`);
  lines.push('', 'One run is one sample: a change of one task can be chance.');
  return lines.join('\n');
}
