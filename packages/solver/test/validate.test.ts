// Validation of invalid combinations. Each case must produce a plain-language error naming the constraint, and the
// solver must refuse the sketch (solved false) with the input geometry returned unchanged.

import { describe, expect, test } from 'vitest';
import { validateSketch, isValid } from '../src/validate';
import { solveSketch } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import type { DiagnosticCode, SketchInput } from '../src/types';
import { arc, circle, con, line, pt, sketch } from './fixtures';

const modP = loadPlanegcs();
const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });

const base = [pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B'), circle('K', 'A', 4), pt('Q', 3, 3)];

function refused(name: string, s: SketchInput, code: DiagnosticCode, constraintId?: string): void {
  test(name, async () => {
    const diags = validateSketch(s);
    expect(isValid(diags)).toBe(false);
    const hit = diags.find((d) => d.severity === 'error' && d.code === code);
    expect(hit, `expected ${code}, got ${diags.map((d) => d.code).join(', ')}`).toBeDefined();
    if (constraintId !== undefined) expect(hit!.constraintIds).toContain(constraintId);
    expect(hit!.message.length).toBeGreaterThan(10);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(false);
    expect(r.status).toBe('failed');
    // The caller's coordinates come back unchanged (ids used twice have no single value, so they are skipped).
    const count = new Map<string, number>();
    for (const e of s.entities) count.set(e.id, (count.get(e.id) ?? 0) + 1);
    for (const e of s.entities) if (e.kind === 'point' && count.get(e.id) === 1) expect(r.points[e.id]).toEqual({ x: e.x, y: e.y });
  });
}

describe('invalid combinations are refused with plain messages', () => {
  refused('parallel between a point and a line', sketch(base, [con({ kind: 'parallel', a: 'Q', b: 'L' }, 'bad')]), 'invalid-combination', 'bad');
  refused('perpendicular between two circles', sketch(base, [con({ kind: 'perpendicular', a: 'K', b: 'K' }, 'bad')]), 'invalid-combination', 'bad');
  refused('horizontal on a circle', sketch(base, [con({ kind: 'horizontal', line: 'K' }, 'bad')]), 'invalid-combination', 'bad');
  refused('negative distance', sketch(base, [con({ kind: 'distance', a: P('A'), b: P('B'), value: -5 }, 'bad')]), 'invalid-value', 'bad');
  refused('radius on a line', sketch(base, [con({ kind: 'radius', entity: 'L', value: 3 }, 'bad')]), 'invalid-combination', 'bad');
  refused('zero radius on a circle', sketch(base, [con({ kind: 'radius', entity: 'K', value: 0 }, 'bad')]), 'invalid-value', 'bad');
  refused('internal tangency between a line and a circle', sketch(base, [con({ kind: 'tangent', a: 'L', b: 'K', internal: true }, 'bad')]), 'invalid-combination', 'bad');
  refused('tangent between two lines with no shared end point', sketch(
    [...base, pt('C', 0, 9), pt('D', 10, 9), line('M', 'C', 'D')],
    [con({ kind: 'tangent', a: 'L', b: 'M' }, 'bad')],
  ), 'invalid-combination', 'bad');
  refused('midpoint constraint whose point is the line end point', sketch(base, [con({ kind: 'midpoint', point: P('A'), line: 'L' }, 'bad')]), 'invalid-combination', 'bad');
  refused('equal between a line and a circle', sketch(base, [con({ kind: 'equal', a: 'L', b: 'K' }, 'bad')]), 'invalid-combination', 'bad');
  refused('angle between a line and a circle', sketch(base, [con({ kind: 'angle', a: 'L', b: 'K', value: 0.5 }, 'bad')]), 'invalid-combination', 'bad');
  refused('collinear with a point', sketch(base, [con({ kind: 'collinear', a: 'Q', b: 'L' }, 'bad')]), 'invalid-combination', 'bad');
  refused('point selection with a role the point does not have', sketch(base, [con({ kind: 'fixed', point: P('Q', 'start') }, 'bad')]), 'invalid-combination', 'bad');
  refused('constraint on a missing entity', sketch(base, [con({ kind: 'horizontal', line: 'Nope' }, 'bad')]), 'invalid-reference', 'bad');
  refused('duplicate entity id', sketch([pt('A', 0, 0), pt('A', 1, 1)], []), 'invalid-reference');
  refused('zero-length line', sketch([pt('A', 2, 2), pt('B', 2, 2), line('L', 'A', 'B')], []), 'degenerate-geometry');
  refused('zero-radius circle', sketch([pt('C', 0, 0), circle('K', 'C', 0)], []), 'invalid-value');
  refused('arc whose end points are at different distances from the centre',
    sketch([pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 6), arc('A', 'C', 'S', 'E')], []), 'degenerate-geometry');
});

describe('valid sketches pass validation', () => {
  test('the base sketch is valid and solvable', async () => {
    const s = sketch(base, [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'horizontal', line: 'L' }, 'h')]);
    expect(isValid(validateSketch(s))).toBe(true);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
  });

  test('a point pair and a point on a curve are valid forms', () => {
    const s = sketch(base, [
      con({ kind: 'horizontal', a: P('A'), b: P('B') }, 'hp'),
      con({ kind: 'coincident', a: P('Q'), curve: 'K' }, 'on'),
      con({ kind: 'coincident', a: P('Q'), curve: 'L' }, 'onl'),
    ]);
    expect(isValid(validateSketch(s))).toBe(true);
  });

  test('a disabled invalid constraint is inactive, not an error', () => {
    const s = sketch(base, [con({ kind: 'parallel', a: 'Q', b: 'L' }, 'off', false)]);
    expect(isValid(validateSketch(s))).toBe(true);
  });
});
