import { afterAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine } from '@cad/engine/headless';
import { Evaluator } from '../src/evaluate';
import { ALL_TASKS } from '../src/tasks';
import { testTasks } from './task-suite';

testTasks('machine');

describe('a car with wheels from the library', () => {
  const engine = createHeadlessEngine();
  afterAll(() => engine.dispose());

  it('is marked as one with printed wheels is', async () => {
    const task = ALL_TASKS.find((t) => t.id === 'machine-1-car')!;
    const wheel = (x: string, y: number): string => `part("wheel-60mm", at: (${x}, ${y} mm, axle_z), facing: ${y > 0 ? 'Y' : '-Y'})`;
    const program = task.reference
      .replace('param wheel_d = 50 mm', 'param wheel_d = 60 mm')
      .replace(/back_left = extrude[^\n]*/, `back_left = ${wheel('back_x', 39)}`)
      .replace(/back_right = move[^\n]*/, `back_right = ${wheel('back_x', -39)}`)
      .replace(/front_left = extrude[^\n]*/, `front_left = ${wheel('front_x', 39)}`)
      .replace(/front_right = move[^\n]*/, `front_right = ${wheel('front_x', -39)}`);
    const marks = await new Evaluator(engine).mark(task, program);
    const of = (id: string) => marks.checks.find((c) => c.id === id)!;
    expect(of('parts').actual).toMatch(/and 4 bought/);
    for (const id of ['parts', 'stands', 'drives', 'steers']) expect(of(id), of(id).actual).toMatchObject({ pass: true });
  });
});
