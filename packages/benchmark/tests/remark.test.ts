import { describe, expect, it } from 'vitest';
import type { Marks } from '../src/evaluate';
import { reach } from '../src/fit';
import { marked } from '../src/run/suite';
import type { Solid } from '../src/solid';
import type { CheckResult, TaskResult } from '../src/types';

const check = (pass: boolean): CheckResult => ({ id: 'desk', group: 'shape', label: '', weight: 1, pass, expected: '', actual: '' });
const marks = (score: number): Marks => ({ checks: [check(score === 1)], score, overlap: 1, turned: false });
const stored = { taskId: 't', status: 'partial', score: 0.5, end: 'answered', checks: [check(false)], failures: ['lastBuildFailed', 'shape', 'falseClaim'], ms: 7 } as unknown as TaskResult;

describe('marking a stored run again', () => {
  it('changes the marks and what follows from them, and nothing else', () => {
    expect(marked(stored, marks(1))).toMatchObject({ status: 'passed', score: 1, failures: ['lastBuildFailed'], ms: 7 });
    expect(marked({ ...stored, status: 'passed', score: 1, failures: [] }, marks(0))).toMatchObject({ status: 'failed', failures: ['shape', 'falseClaim'] });
  });
  it('a distance is measured to the surface, not to the next step', () => {
    const wall = { has: (p: readonly number[]) => p[2]! >= 0.5 || p[2]! <= -25.5 } as unknown as Solid;
    const gap = reach(wall, [0, 0, -12.5], [0, 0, 1], 60)! + reach(wall, [0, 0, -12.5], [0, 0, -1], 60)!;
    expect(gap).toBeCloseTo(26, 2);
  });
});
