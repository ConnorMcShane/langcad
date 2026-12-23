// The evaluator gives the same program the same marks, wherever and however often it runs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine, type HeadlessEngine } from '@cad/engine/headless';
import { Evaluator } from '../src/evaluate';
import { ALL_TASKS, TASKS } from '../src/tasks';

let engine: HeadlessEngine;
let evaluator: Evaluator;
beforeAll(() => {
  engine = createHeadlessEngine();
  evaluator = new Evaluator(engine);
});
afterAll(() => engine.dispose());

describe('the evaluator', () => {
  it('gives the same marks twice, also from a fresh engine', async () => {
    const task = TASKS[1]!;
    const wrong = task.traps[0]!.change(task.reference);
    const first = await evaluator.mark(task, wrong);
    const other = createHeadlessEngine();
    expect(await new Evaluator(other).mark(task, wrong)).toEqual(first);
    await other.dispose();
  });

  it('does not mind where the origin is, and says when a part is only turned', async () => {
    const task = TASKS.find((t) => t.id === 'text-1-wall-bracket')!;
    const moved = `${task.reference}away = move(bracket, by: (13 mm, -7 mm, 0))\n`;
    expect((await evaluator.mark(task, moved)).checks.find((c) => c.id === 'shape')?.pass).toBe(true);
    const turned = await evaluator.mark(task, `${task.reference}away = rotate(bracket, about: Z, angle: 90 deg)\n`);
    expect(turned.turned).toBe(true);
    expect(turned.score).toBeLessThan(0.7);
  });

  it('a program that does not build scores 0, whatever is in it', async () => {
    const task = TASKS[0]!;
    expect((await evaluator.mark(task, task.reference.replace('radius: 6 mm', 'radius: 600 mm'))).score).toBe(0);
  });

  it('every task has a name of its own, and no task tells the answer', () => {
    expect(new Set(ALL_TASKS.map((t) => t.id)).size).toBe(ALL_TASKS.length);
    for (const t of ALL_TASKS) expect(new Set(t.checks.map((c) => c.id)).size).toBe(t.checks.length);
    for (const c of ['text', 'image', 'edit']) expect(TASKS.filter((t) => t.category === c && !t.heldOut)).toHaveLength(3);
  });
});
