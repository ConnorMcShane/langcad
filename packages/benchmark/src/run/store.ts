// Where runs are kept: benchmarks/runs in the repository, one folder for each run. Nothing here ever deletes one.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGE_VERSION } from '@cad/document';
import { CadWorkbench } from '@cad/engine';
import { headOf } from '../analysis';
import type { Task } from '../task';
import { BENCHMARK_VERSION } from '../tasks';
import type { Run, RunHead, Versions } from '../types';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const RUNS = join(ROOT, 'benchmarks/runs');
/** Pictures of the right answers, by the hash of the task. */
export const REFERENCES = join(ROOT, 'benchmarks/references');
const DRAWINGS = join(ROOT, 'packages/benchmark/drawings');

export const hash = (...parts: readonly (string | Buffer)[]): string => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex').slice(0, 12);
};

export const drawing = (name: string): Buffer => readFileSync(join(DRAWINGS, name));

export function taskHash(t: Task): string {
  return hash(BENCHMARK_VERSION, t.prompt, t.start ?? '', t.reference, t.drawing ? drawing(t.drawing) : '', JSON.stringify(t.checks.map((c) => [c.id, c.group, c.label, c.weight])));
}

export function versions(system: string): Versions {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  return {
    benchmark: BENCHMARK_VERSION,
    language: LANGUAGE_VERSION,
    guide: hash(system, JSON.stringify(CadWorkbench.tools({ recipes: false }))),
    app: (JSON.parse(readFileSync(join(ROOT, 'apps/web/package.json'), 'utf8')) as { version: string }).version,
    commit: git('rev-parse', '--short', 'HEAD'),
    // Only what can change a result counts. The pages that show results do not.
    dirty: git('status', '--porcelain', '--', 'packages', 'apps/server', ':!packages/benchmark/src/report-html.ts', ':!packages/benchmark/src/analysis.ts', ':!packages/benchmark/src/run/write-report.ts', ':!packages/benchmark/tests').length > 0,
  };
}

export const folder = (id: string): string => join(RUNS, id);

export function save(run: Run): void {
  mkdirSync(folder(run.id), { recursive: true });
  writeFileSync(join(folder(run.id), 'run.json'), `${JSON.stringify(run, null, 1)}\n`);
  writeFileSync(join(folder(run.id), 'head.json'), `${JSON.stringify(headOf(run), null, 1)}\n`);
}

export function load(id: string): Run {
  return JSON.parse(readFileSync(join(folder(id), 'run.json'), 'utf8')) as Run;
}

export function heads(): RunHead[] {
  if (!existsSync(RUNS)) return [];
  return readdirSync(RUNS).flatMap((id) => (existsSync(join(RUNS, id, 'head.json')) ? [JSON.parse(readFileSync(join(RUNS, id, 'head.json'), 'utf8')) as RunHead] : []));
}
