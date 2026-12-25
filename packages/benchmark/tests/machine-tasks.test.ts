import { afterAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine } from '@cad/engine/headless';
import { Evaluator } from '../src/evaluate';
import { ALL_TASKS } from '../src/tasks';
import { testTasks } from './task-suite';

testTasks('machine');

const engine = createHeadlessEngine();
afterAll(() => engine.dispose());

describe('a car with wheels from the library', () => {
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

describe('a quadcopter with propellers from the library', () => {
  const task = ALL_TASKS.find((t) => t.id === 'machine-2-drone')!;
  const drawn = task.reference;
  // The four drawn propellers leave; one from the library stands on each motor.
  const at = ['(reach, 0, high)', '(0, reach, high)', '(-reach, 0, high)', '(0, -reach, high)'];
  const bought = (name: string): string =>
    drawn
      .replace(/prop_plane = [\s\S]*?(?=param roof)/, `param high = low + plate_t + arm_t + 17 mm\n${at.map((a, i) => `prop${i === 0 ? '' : `_${i + 1}`} = part("${name}", at: ${a}, facing: Z)`).join('\n')}\n`);

  const passes = async (program: string): Promise<Map<string, boolean>> => new Map((await new Evaluator(engine).mark(task, program)).checks.map((c) => [c.id, c.pass]));

  it('has them counted like drawn ones', async () => {
    const marked = await passes(bought('propeller-5x4.3x3'));
    for (const id of ['parts', 'spin', 'square', 'motor']) expect(marked.get(id), id).toBe(true);
  });

  it('still needs them to turn', async () => {
    const marked = await passes(bought('propeller-5x4.3x3').replace(/spin_3 = [^\n]*\n/, ''));
    expect(marked.get('spin')).toBe(false);
  });
});
