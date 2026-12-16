// P3-03b: the distance between two lines on the same axis. Two horizontal lines are parallel already, so the implicit
// parallel between them is redundant. The solver must not report it. A rectangle with horizontal and vertical sides and
// one gap has no redundancy: the gap is the only size. The expected positions are worked out by hand in each comment.

import { describe, expect, test } from 'vitest';
import { solveSketch } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import type { SketchInput, SolveResult } from '../src/types';
import { con, line, pt, sketch } from './fixtures';
import { maxIndependent } from './independent';

const modP = loadPlanegcs();

async function run(s: SketchInput): Promise<SolveResult> {
  const r = solveSketch(await modP, s, {});
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.solved).toBe(true);
  expect(r.residualMax).toBeLessThan(1e-6);
  expect(maxIndependent(s, r)).toBeLessThan(1e-6);
  return r;
}

/** A 60 x 40 rectangle with corners A (0,0), B (60,0), C (60,40), D (0,40), sides horizontal and vertical. */
function rectangle(gap?: { a: string; b: string; value: number }) {
  const entities = [
    pt('A', 0, 0),
    pt('B', 60, 0),
    pt('C', 60, 40),
    pt('D', 0, 40),
    line('bottom', 'A', 'B'),
    line('right', 'B', 'C'),
    line('top', 'C', 'D'),
    line('left', 'D', 'A'),
  ];
  const constraints = [
    con({ kind: 'horizontal', line: 'bottom' }, 'hb'),
    con({ kind: 'vertical', line: 'right' }, 'vr'),
    con({ kind: 'horizontal', line: 'top' }, 'ht'),
    con({ kind: 'vertical', line: 'left' }, 'vl'),
  ];
  if (gap) constraints.push(con({ kind: 'distance', a: gap.a, b: gap.b, value: gap.value } as never, 'gap'));
  return sketch(entities, constraints);
}

describe('P3-03b: the gap between two lines on the same axis is not redundant', () => {
  test('bottom and top (horizontal), 50 mm apart: the top edge moves to y = 50, no redundancy', async () => {
    // The bottom edge stays at y = 0; the top edge is 50 above it, so C and D are at y = 50. The sides keep their
    // vertical direction, so only one size is in the sketch and nothing is redundant.
    const r = await run(rectangle({ a: 'bottom', b: 'top', value: 50 }));
    expect(r.redundant).toEqual([]);
    // A partly redundant constraint is not in `redundant`, but it is a 'redundant' diagnostic: none may be reported.
    expect(r.diagnostics.filter((d) => d.code === 'redundant')).toEqual([]);
    expect(r.conflicting).toEqual([]);
    expect(r.status).not.toBe('over');
    expect(r.points.C!.y - r.points.B!.y).toBeCloseTo(50, 6);
    expect(r.points.D!.y - r.points.A!.y).toBeCloseTo(50, 6);
  });

  test('left and right (vertical), 70 mm apart: the right edge moves to x = 70, the left edge stays at x = 0, no redundancy', async () => {
    // The left edge stays at x = 0 (A and D keep their place); the right edge is 70 to its right, so B and C are at x = 70.
    const r = await run(rectangle({ a: 'left', b: 'right', value: 70 }));
    expect(r.redundant).toEqual([]);
    // A partly redundant constraint is not in `redundant`, but it is a 'redundant' diagnostic: none may be reported.
    expect(r.diagnostics.filter((d) => d.code === 'redundant')).toEqual([]);
    expect(r.conflicting).toEqual([]);
    expect(r.points.B!.x - r.points.A!.x).toBeCloseTo(70, 6);
    expect(r.points.C!.x - r.points.D!.x).toBeCloseTo(70, 6);
  });
});
