import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RECIPES } from '@cad/engine';
import { createHeadlessEngine, type HeadlessEngine } from '@cad/engine/headless';
import { Evaluator } from '../src/evaluate';
import { gearsRun } from '../src/motion';
import { ALL_TASKS } from '../src/tasks';

/** The recipe followed to the letter, with other sizes and numbers of teeth. */
function pair(one: number, two: number): string {
  const recipe = RECIPES.find((r) => r.name === 'gear-wheel')!.program;
  return recipe.replace('tooth_size = 1.5 mm', 'tooth_size = 3 mm').replace('thick = 6 mm', 'thick = 10 mm').replace('teeth: 15', `teeth: ${one}`).replace('teeth: 36', `teeth: ${two}`).replace('(15 + 36)', `(${one} + ${two})`);
}

describe('the gear recipe', () => {
  let engine: HeadlessEngine;
  beforeAll(() => {
    engine = createHeadlessEngine();
  });
  afterAll(() => engine.dispose());

  it.each([[14, 22], [18, 45]] as const)('two gears of %i and %i teeth run together', async (one, two) => {
    const task = { ...ALL_TASKS.find((t) => t.id === 'complex-2-gear-pair')!, checks: gearsRun({ teeth: [one, two], module: 3, z: 5 }) };
    const mark = await new Evaluator(engine).mark(task, pair(one, two));
    expect(mark.checks.filter((c) => !c.pass)).toEqual([]);
    expect(mark.score).toBe(1);
  });
});
