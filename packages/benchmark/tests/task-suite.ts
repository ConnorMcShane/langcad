// The evaluator is only worth something when it is right itself: every reference gets full marks, every known mistake is caught by the
// check that is meant for it, doing nothing gets nothing, and the same program always gets the same marks.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine, type HeadlessEngine } from '@cad/engine/headless';
import { Evaluator, measure } from '../src/evaluate';
import { ALL_TASKS } from '../src/tasks';
import type { Category } from '../src/types';

export function testTasks(category: Category): void {
  let engine: HeadlessEngine;
  let evaluator: Evaluator;
  beforeAll(() => {
    engine = createHeadlessEngine();
    evaluator = new Evaluator(engine);
  });
  afterAll(() => engine.dispose());

  describe.each(ALL_TASKS.filter((t) => t.category === category).map((t) => [t.id, t] as const))('%s', (_id, task) => {
  it('the reference gets full marks', async () => {
    const part = await measure(engine, task.reference);
    const m = await evaluator.mark(task, part);
    expect(m.checks.filter((c) => !c.pass)).toEqual([]);
    expect(m.score).toBe(1);
    // A right part must not get a warning about a shape that is wrong: a model would then change it.
    expect(part.built.report.diagnostics.filter((d) => ['HOLE_FILLED', 'CUT_BESIDE_BODY'].includes(d.code))).toEqual([]);
  });

  it.each(task.traps.map((t) => [t.what, t] as const))('catches: %s', async (_what, trap) => {
    const wrong = trap.change(task.reference);
    expect(wrong).not.toBe(task.reference);
    // A trap that does not build would prove nothing about the checks.
    const part = await measure(engine, wrong);
    expect(part.built.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const m = await evaluator.mark(task, part);
    const failed = m.checks.filter((c) => !c.pass).map((c) => c.id);
    for (const id of trap.caughtBy) expect(failed).toContain(id);
    expect(m.score).toBeLessThan(1);
  });

  it('no program, and an untouched part, score 0', async () => {
    expect((await evaluator.mark(task, null)).score).toBe(0);
    if (task.start !== undefined) expect((await evaluator.mark(task, task.start)).score).toBe(0);
  });
});
}
