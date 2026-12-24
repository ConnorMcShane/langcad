import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RECIPES } from '@cad/engine';
import { createHeadlessEngine, type HeadlessEngine } from '@cad/engine/headless';
import { Evaluator } from '../src/evaluate';
import { gearsRun } from '../src/motion';
import { ALL_TASKS } from '../src/tasks';

/** The recipe followed to the letter: the same lines twice, the second time with other names and a gap where the first gear has a tooth. */
function pair(one: number, two: number): string {
  const recipe = RECIPES.find((r) => r.name === 'gear-wheel')!.program.replace('param teeth = 14', `param teeth = ${one}`);
  const lines = recipe.split('\n').filter((l) => l !== '' && !l.startsWith('#'));
  const own = [...recipe.matchAll(/^(?:param )?(\w+) = /gm)].map((m) => m[1]!).filter((n) => n !== 'module_size');
  const second = lines.slice(1).filter((l) => !l.startsWith('param module_size')).map((l) => own.reduce((s, n) => s.replace(new RegExp(`\\b${n}\\b(?!:)`, 'g'), `${n}_b`), l)).join('\n');
  return `${recipe}\n${second.replace(`teeth_b = ${one}`, `teeth_b = ${two}`).replace('first_b = 0 deg', 'first_b = 180 deg - 180 deg / teeth_b')}\nmoved = move(gear_b, by: (rp + rp_b, 0, 0))\n`;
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
