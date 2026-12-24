// The check of a new model, on made-up runs: nothing here calls a model or writes a run.
import { afterAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine } from '@cad/engine/headless';
import { summarize } from '../src/analysis';
import { CHECK_NOTE, checkReport, claudeLabel, earlier } from '../src/check';
import { heads } from '../src/run/store';
import { runSuite } from '../src/run/suite';
import { TASKS } from '../src/tasks';
import type { RunHead, TaskHead, TaskResult } from '../src/types';

const engine = createHeadlessEngine();
afterAll(() => engine.dispose());

const task = (taskId: string, score: number, heldOut = false): TaskHead => ({ taskId, title: `Title of ${taskId}`, category: 'text', level: 1, heldOut, taskHash: 'h', status: score === 1 ? 'passed' : 'partial', score, completed: true, ms: 1000, builds: 1, failures: [], picture: null });
const run = (key: string, at: string, tasks: readonly TaskHead[], more: Partial<RunHead> = {}): RunHead => ({
  schema: 1, id: `${at}-${key}`, startedAt: at, finishedAt: at, note: CHECK_NOTE,
  model: { key, label: claudeLabel(key) ?? key, provider: 'P', resolved: key, where: 'cloud', images: true },
  config: { effort: 'medium' }, versions: { benchmark: '2.0', language: '1.10', guide: 'g', app: '1', commit: 'c', dirty: false },
  whole: true, tasks, summary: summarize(tasks.map((t) => ({ ...t, errors: { BAD_WORD: 2 }, usage: null }) as unknown as TaskResult)), ...more,
});

describe('the check of a new model', () => {
  it('names any Claude model from its id', () => {
    expect(['claude-haiku-5-5', 'claude-opus-7', 'claude-haiku-4-5-20251001', 'qwen4-35b'].map(claudeLabel)).toEqual(['Claude Haiku 5.5', 'Claude Opus 7', 'Claude Haiku 4.5', null]);
  });

  it('goes on with its own paused run, and not with one of another model, guide, effort or kind', () => {
    const of = { key: 'claude-new-1', versions: { benchmark: '2.0', language: '1.10', guide: 'g' }, config: { effort: 'medium', temperature: undefined } };
    const own = run('claude-new-1', '2026-01-02', [task('a', 1)]);
    const not = [
      run('claude-old-1', '2026-01-03', [task('a', 1)]),
      run('claude-new-1', '2026-01-04', [task('a', 1)], { note: 'by hand' }),
      run('claude-new-1', '2026-01-05', [task('a', 1)], { config: { effort: 'high' } }),
      run('claude-new-1', '2026-01-06', [task('a', 1)], { versions: { ...own.versions, guide: 'old' } }),
      run('claude-new-1', '2026-01-07', [task('trial', 1)]),
    ];
    expect(earlier([...not, own], of, ['a', 'b'])).toBe(own);
    expect(earlier(not, of, ['a', 'b'])).toBeNull();
  });

  it('compares with the best other model, and never names a held-out task', () => {
    const old = run('claude-old-1', '2026-01-01', [task('a', 1), task('b', 0.5), task('x-h-1', 1, true)]);
    const now = run('claude-new-1', '2026-01-02', [task('a', 0.5), task('b', 1), task('x-h-1', 0.25, true)]);
    const text = checkReport(now, run('claude-new-1', '2026-01-03', [task('t', 1)], { whole: false }), [old, now]);
    expect(text).toContain('Claude New 1: place 2 of 2');
    expect(text).toContain('better: b (50% to 100%)');
    expect(text).toContain('worse: a (100% to 50%)');
    expect(text).toContain('BAD_WORD 6');
    expect(text).toContain('Tasks on trial: 100%, 1 of 1 passed');
    expect(text).not.toContain('-h-');
    expect(text).not.toContain('older language');
    expect(checkReport(now, null, [now])).toContain('nothing to compare with');
  });

  it('stops at once, and stores nothing, when the service does not know the model', async () => {
    const before = heads().length;
    let asked = 0;
    const runner = { info: run('claude-none-1', '', []).model, config: {}, open: async () => undefined, close: async () => undefined, run: async () => (asked++, { end: 'failed' as const, answer: '', rounds: 0, usage: null, error: 'no such model' }) };
    await expect(runSuite({ runner, engine, tasks: TASKS.slice(0, 3), note: '', log: () => undefined, signal: new AbortController().signal })).rejects.toThrow('no such model');
    expect(asked).toBe(1);
    expect(heads()).toHaveLength(before);
  });
});
