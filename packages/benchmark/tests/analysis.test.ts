import { describe, expect, it } from 'vitest';
import { compareRuns, compareVersions, duration, headOf, leaderboard, summarize, tokens } from '../src/analysis';
import type { Run, RunHead, TaskResult } from '../src/types';
import { diffLines } from '../src/view/diff';

const task = (over: Partial<TaskResult>): TaskResult => ({
  taskId: 't', title: 'T', category: 'text', level: 1, heldOut: false, taskHash: 'h', prompt: '', drawing: null, start: null, status: 'passed', score: 1, completed: true, checks: [], overlap: 1,
  program: '', end: 'answered', answer: '', failures: [], errors: {}, builds: 1, rounds: 1, ms: 1000, usage: { input: 10, cached: 5, output: 2 }, steps: [], picture: null, ...over,
});
const run = (id: string, model: string, tasks: readonly TaskResult[], over: Partial<Run> = {}): Run => ({
  schema: 1, id, startedAt: `2026-01-${id}T00:00:00Z`, finishedAt: '', note: '', model: { key: model, label: model, provider: 'x', resolved: model, where: 'local', images: false }, config: {},
  versions: { benchmark: '1.0', language: '1.0', guide: 'g', app: '0', commit: 'c', dirty: false }, whole: true, summary: summarize(tasks), tasks, ...over,
});

describe('adding up', () => {
  it('weighs the categories the same, however many tasks each has', () => {
    const s = summarize([task({ score: 1 }), task({ score: 1 }), task({ score: 1 }), task({ category: 'edit', score: 0, status: 'failed' })]);
    expect(s.score).toBe(0.5);
    expect(s.all.passed).toBe(3);
    expect(s.usage).toEqual({ input: 40, cached: 20, output: 8 });
  });

  it('counts a task the model cannot take as 0, and says how many it took', () => {
    const s = summarize([task({}), task({ category: 'image', status: 'unavailable', score: 0, completed: false, usage: null })]);
    expect(s.score).toBe(0.5);
    expect(s.byCategory.image).toMatchObject({ score: 0, taken: 0, total: 1 });
  });

  it('keeps the scores of held-out tasks apart', () => {
    const s = summarize([task({ score: 1 }), task({ heldOut: true, score: 0.2 })]);
    expect(s.open?.score).toBe(1);
    expect(s.heldOut?.score).toBeCloseTo(0.2);
  });
});

describe('the leaderboard', () => {
  const heads = (...runs: Run[]): RunHead[] => runs.map(headOf);
  it('ranks the latest whole run of each model, and gives the one before it', () => {
    const { standings } = leaderboard(heads(run('03', 'a', [task({ score: 0.4 })]), run('01', 'a', [task({ score: 0.9 })]), run('02', 'b', [task({ score: 0.6 })]), run('04', 'b', [task({ score: 1 })], { whole: false })));
    expect(standings.map((s) => [s.run.id, s.previous?.id ?? null, s.runs])).toEqual([['02', null, 1], ['03', '01', 2]]);
  });

  it('ranks only the newest benchmark version, compared as numbers', () => {
    const old = run('05', 'a', [task({})]);
    const { version, standings } = leaderboard(heads({ ...old, versions: { ...old.versions, benchmark: '1.9' } }, { ...run('02', 'b', [task({ score: 0.1 })]), versions: { ...old.versions, benchmark: '1.10' } }));
    expect(version).toBe('1.10');
    expect(standings.map((s) => s.run.model.key)).toEqual(['b']);
    expect(compareVersions('2.0', '1.10')).toBeGreaterThan(0);
  });

  it('says what got better and worse, and does not compare a task that changed', () => {
    const before = headOf(run('01', 'a', [task({ taskId: 'up', score: 0.2 }), task({ taskId: 'down' }), task({ taskId: 'same' }), task({ taskId: 'new-rules', taskHash: 'old' }), task({ taskId: 'gone' })]));
    const after = headOf(run('02', 'a', [task({ taskId: 'up' }), task({ taskId: 'down', score: 0.5 }), task({ taskId: 'same' }), task({ taskId: 'new-rules', score: 0 }), task({ taskId: 'added' })]));
    expect(Object.fromEntries(compareRuns(before, after).map((c) => [c.taskId, c.change]))).toEqual({ up: 'better', down: 'worse', same: 'same', 'new-rules': 'taskChanged', gone: 'removed', added: 'added' });
  });
});

it('writes times and tokens for people', () => {
  expect([duration(900), duration(61_000), duration(120_000), duration(3_700_000)]).toEqual(['1 s', '1 min 1 s', '2 min', '1 h 1 min']);
  expect([tokens(999), tokens(1500), tokens(85_000), tokens(2_500_000)]).toEqual(['999', '1.5k', '85k', '2.5M']);
});

it('shows what changed between two programs', () => {
  expect(diffLines('a\nb\nc', 'a\nx\nc\nd')).toEqual([
    { kind: 'same', text: 'a' },
    { kind: 'removed', text: 'b' },
    { kind: 'added', text: 'x' },
    { kind: 'same', text: 'c' },
    { kind: 'added', text: 'd' },
  ]);
});
