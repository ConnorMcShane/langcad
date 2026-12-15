// One case per constraint kind, plus the point-pair and point-on-curve forms the spec asks for.
// Each case is a small sketch with a perturbed start. The solve runs inside the test body. The solution must
// verify, the independent residuals must hold, and the DOF must match the value derived by hand in the comment
// (variables minus independent rows; an arc carries centre, two end points, two angles and a radius, with four rules).

import { describe, expect, test } from 'vitest';
import { solveSketch } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import type { SketchInput, SolveResult, PointSel } from '../src/types';
import { arc, circle, con, line, pt, sketch } from './fixtures';
import { maxIndependent } from './independent';

const modP = loadPlanegcs();

const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self'): PointSel => ({ entity, point });

interface Expect {
  dof?: number;
  status?: SolveResult['status'];
}

function check(name: string, s: SketchInput, want: Expect = {}): void {
  test(name, async () => {
    const r = solveSketch(await modP, s);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.solved).toBe(true);
    expect(r.consistent).toBe(true);
    expect(r.residualMax).toBeLessThan(1e-6);
    expect(maxIndependent(s, r)).toBeLessThan(1e-6);
    if (want.dof !== undefined) expect(r.dof).toBe(want.dof);
    if (want.status !== undefined) expect(r.status).toBe(want.status);
  });
}

describe('constraint kinds: residuals and DOF', () => {
  // Point pair: A fixed (2) and B coincident with A (2). 4 vars, 4 rows -> 0.
  check('coincident point pair', sketch(
    [pt('A', 0, 0), pt('B', 5, 5)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'coincident', a: P('B'), b: P('A') }, 'cc')],
  ), { dof: 0, status: 'fully' });

  // A, B fixed (4 rows); P free (2 vars), on line AB (1 row). 6 vars, 5 rows -> 1.
  check('point on line', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B'), pt('P', 3, 4)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'coincident', a: P('P'), curve: 'L' }, 'on')],
  ), { dof: 1, status: 'under' });

  // C fixed (2), radius (1), P on circle (1). Vars C 2 + r 1 + P 2 = 5 -> 1.
  check('point on circle', sketch(
    [pt('C', 0, 0), circle('K', 'C', 5), pt('P', 4, 4)],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'K', value: 5 }, 'rK'), con({ kind: 'coincident', a: P('P'), curve: 'K' }, 'on')],
  ), { dof: 1, status: 'under' });

  // Arc: C 2 + S 2 + E 2 + 2 angles + r 1 = 9, plus P 2 = 11 vars.
  // Rows: arc rules 4, C fixed 2, radius 1, point-on-arc 1 = 8 -> 3.
  check('point on arc (full circle semantics)', sketch(
    [pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 5), arc('A', 'C', 'S', 'E'), pt('P', -4, -2)],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'A', value: 5 }, 'rA'), con({ kind: 'coincident', a: P('P'), curve: 'A' }, 'on')],
  ), { dof: 3, status: 'under' });

  // Vars 8. Rows: A fixed 2, C fixed 2, horizontal 1, vertical 1 = 6 -> 2.
  check('horizontal and vertical lines', sketch(
    [pt('A', 0, 0), pt('B', 10, 3), line('L1', 'A', 'B'), pt('C', 0, 0), pt('D', 4, 9), line('L2', 'C', 'D')],
    [
      con({ kind: 'fixed', point: P('A') }, 'fA'),
      con({ kind: 'fixed', point: P('C') }, 'fC'),
      con({ kind: 'horizontal', line: 'L1' }, 'h'),
      con({ kind: 'vertical', line: 'L2' }, 'v'),
    ],
  ), { dof: 2, status: 'under' });

  // Point pairs: E fixed (2), F horizontal/vertical to E (1). 4 vars, 3 rows -> 1.
  check('horizontal point pair', sketch(
    [pt('E', 1, 1), pt('F', 6, 4)],
    [con({ kind: 'fixed', point: P('E') }, 'fE'), con({ kind: 'horizontal', a: P('F'), b: P('E') }, 'h')],
  ), { dof: 1, status: 'under' });

  check('vertical point pair', sketch(
    [pt('E', 1, 1), pt('F', 6, 4)],
    [con({ kind: 'fixed', point: P('E') }, 'fE'), con({ kind: 'vertical', a: P('F'), b: P('E') }, 'v')],
  ), { dof: 1, status: 'under' });

  // A, B, C fixed (6); D free (2); perpendicular (1). 8 vars, 7 rows -> 1.
  check('perpendicular lines', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'perpendicular', a: 'L1', b: 'L2' }, 'perp')],
  ), { dof: 1, status: 'under' });

  // Same counts as perpendicular: 8 vars, 7 rows -> 1.
  check('parallel lines', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 7, 9), line('L2', 'C', 'D')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'parallel', a: 'L1', b: 'L2' }, 'par')],
  ), { dof: 1, status: 'under' });

  // Line to circle. Vars: C 2 + r 1 + A 2 + B 2 = 7. Rows: C fixed 2, r 1, A fixed 2, tangent 1 = 6 -> 1.
  check('tangent line to circle', sketch(
    [pt('C', 0, 0), circle('K', 'C', 10), pt('A', -20, 0), pt('B', -5, 9), line('L', 'A', 'B')],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'K', value: 10 }, 'rK'), con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'tangent', a: 'L', b: 'K' }, 't')],
  ), { dof: 1, status: 'under' });

  // Circle to circle. Vars: C1 2 + r1 1 + C2 2 + r2 1 = 6. Rows: C1 fixed 2, r1 1, r2 1, tangent 1 = 5 -> 1.
  check('tangent circle to circle, external', sketch(
    [pt('C1', 0, 0), circle('K1', 'C1', 5), pt('C2', 7, 1), circle('K2', 'C2', 3)],
    [con({ kind: 'fixed', point: P('C1') }, 'f1'), con({ kind: 'radius', entity: 'K1', value: 5 }, 'r1'), con({ kind: 'radius', entity: 'K2', value: 3 }, 'r2'), con({ kind: 'tangent', a: 'K1', b: 'K2' }, 't')],
  ), { dof: 1, status: 'under' });

  check('tangent circle to circle, internal', sketch(
    [pt('C1', 0, 0), circle('K1', 'C1', 5), pt('C2', 1, 1), circle('K2', 'C2', 3)],
    [con({ kind: 'fixed', point: P('C1') }, 'f1'), con({ kind: 'radius', entity: 'K1', value: 5 }, 'r1'), con({ kind: 'radius', entity: 'K2', value: 3 }, 'r2'), con({ kind: 'tangent', a: 'K1', b: 'K2', internal: true }, 't')],
  ), { dof: 1, status: 'under' });

  // Line to arc, generic. Vars: arc 9 + P 2 + Q 2 = 13. Rows: arc rules 4, C fixed 2, radius 1, P fixed 2, tangent 1 = 10 -> 3.
  check('tangent line to arc (generic)', sketch(
    [pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 5), arc('A', 'C', 'S', 'E'), pt('P', -20, 3), pt('Q', -5, -9), line('L', 'P', 'Q')],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'A', value: 5 }, 'rA'), con({ kind: 'fixed', point: P('P') }, 'fP'), con({ kind: 'tangent', a: 'L', b: 'A' }, 't')],
  ), { dof: 3, status: 'under' });

  // Line to arc at the shared end point S. Vars: arc 9 + Q 2 = 11. Rows: arc rules 4, C fixed 2, radius 1, Q fixed 2, tangent 1 = 10 -> 1.
  check('tangent line to arc at shared end point', sketch(
    [pt('C', 0, 0), pt('S', 0, 5), pt('E', -5, 0), arc('A', 'C', 'S', 'E'), pt('Q', 12, 5), line('L', 'S', 'Q')],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'A', value: 5 }, 'rA'), con({ kind: 'fixed', point: P('Q') }, 'fQ'), con({ kind: 'tangent', a: 'L', b: 'A' }, 't')],
  ), { dof: 1, status: 'under' });

  // Two lines tangent at a shared end point. A, C fixed (4 rows); B free (2); tangent 1. 6 vars, 5 rows -> 1.
  check('tangent two lines at a shared end point', sketch(
    [pt('A', 0, 0), pt('B', 10, 2), pt('C', 20, 4), line('L1', 'A', 'B'), line('L2', 'B', 'C')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'tangent', a: 'L1', b: 'L2' }, 't')],
  ), { dof: 1, status: 'under' });

  // Arc to arc, generic. Vars: 9 + 9 = 18. Rows: C1 fixed 2, C2 fixed 2, r1 1, arc rules 8, tangent 1 = 14 -> 4.
  // The second radius is free, so the tangency fixes it (r2 = 10 - 5) and is not redundant.
  check('tangent arc to arc (generic)', sketch(
    [
      pt('C1', 0, 0), pt('S1', 5, 0), pt('E1', 0, 5), arc('A1', 'C1', 'S1', 'E1'),
      pt('C2', 10, 0), pt('S2', 15, 0), pt('E2', 10, 5), arc('A2', 'C2', 'S2', 'E2'),
    ],
    [
      con({ kind: 'fixed', point: P('C1') }, 'f1'), con({ kind: 'radius', entity: 'A1', value: 5 }, 'r1'),
      con({ kind: 'fixed', point: P('C2') }, 'f2'),
      con({ kind: 'tangent', a: 'A1', b: 'A2' }, 't'),
    ],
  ), { dof: 4, status: 'under' });

  // Both centres and both radii fixed: the tangency is then a condition on fixed numbers, so it is redundant
  // (its row lies in the span of the others). Rank 14 of 15 rows: DOF 4, 't' reported redundant, status 'over'.
  test('tangency of two arcs with fixed centres and radii is redundant', async () => {
    const s = sketch(
      [
        pt('C1', 0, 0), pt('S1', 5, 0), pt('E1', 0, 5), arc('A1', 'C1', 'S1', 'E1'),
        pt('C2', 10, 0), pt('S2', 15, 0), pt('E2', 10, 5), arc('A2', 'C2', 'S2', 'E2'),
      ],
      [
        con({ kind: 'fixed', point: P('C1') }, 'f1'), con({ kind: 'radius', entity: 'A1', value: 5 }, 'r1'),
        con({ kind: 'fixed', point: P('C2') }, 'f2'), con({ kind: 'radius', entity: 'A2', value: 5 }, 'r2'),
        con({ kind: 'tangent', a: 'A1', b: 'A2' }, 't'),
      ],
    );
    const r = solveSketch(await modP, s);
    expect(r.consistent).toBe(true);
    expect(r.solved).toBe(true);
    expect(r.conflicting).toEqual([]);
    expect(r.redundant).toEqual(['t']);
    expect(r.dof).toBe(4);
    expect(r.status).toBe('under');
    expect(maxIndependent(s, r)).toBeLessThan(1e-6);
  });

  // A, B, C fixed (6); D free (2); equal (1). 8 vars, 7 rows -> 1.
  check('equal lengths', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 6, 8), line('L2', 'C', 'D')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'equal', a: 'L1', b: 'L2' }, 'eq')],
  ), { dof: 1, status: 'under' });

  // Equal radii, circle and arc. Vars: C1 2, K r 1, C2 2, S 2, E 2, 2 angles, A r 1 = 12.
  // Rows: C1 fixed 2, K radius 1, C2 fixed 2, arc rules 4, equal 1 = 10 -> 2.
  check('equal radii, circle and arc', sketch(
    [pt('C1', 0, 0), circle('K', 'C1', 4), pt('C2', 9, 0), pt('S', 9, 6), pt('E', 3, 0), arc('A', 'C2', 'S', 'E')],
    [con({ kind: 'fixed', point: P('C1') }, 'f1'), con({ kind: 'radius', entity: 'K', value: 4 }, 'rK'), con({ kind: 'fixed', point: P('C2') }, 'f2'), con({ kind: 'equal', a: 'K', b: 'A' }, 'eq')],
  ), { dof: 2, status: 'under' });

  // Vars: C1 2, r1 1, C2 2, r2 1 = 6. Rows: C1 fixed 2, concentric 2, r1 1, r2 1 = 6 -> 0.
  check('concentric circles', sketch(
    [pt('C1', 0, 0), circle('K1', 'C1', 5), pt('C2', 2, -1), circle('K2', 'C2', 3)],
    [con({ kind: 'fixed', point: P('C1') }, 'f1'), con({ kind: 'concentric', a: 'K1', b: 'K2' }, 'cc'), con({ kind: 'radius', entity: 'K1', value: 5 }, 'r1'), con({ kind: 'radius', entity: 'K2', value: 3 }, 'r2')],
  ), { dof: 0, status: 'fully' });

  // A, B fixed (4); M free (2); midpoint 2 rows -> 0.
  check('midpoint of a line', sketch(
    [pt('A', 0, 0), pt('B', 10, 4), line('L', 'A', 'B'), pt('M', 4, 3)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'midpoint', point: P('M'), line: 'L' }, 'mid')],
  ), { dof: 0, status: 'fully' });

  // A, B, P1 fixed (6); P2 free (2); symmetric 2 rows -> 0.
  check('symmetric about a line', sketch(
    [pt('A', 0, 0), pt('B', 0, 10), line('AX', 'A', 'B'), pt('P1', 3, 2), pt('P2', -2, 6)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('P1') }, 'f1'), con({ kind: 'symmetric', a: P('P1'), b: P('P2'), about: 'AX' }, 's')],
  ), { dof: 0, status: 'fully' });

  // O, P1 fixed (4); P2 free (2); symmetric 2 rows -> 0.
  check('symmetric about a point', sketch(
    [pt('O', 5, 5), pt('P1', 8, 7), pt('P2', 1, 2)],
    [con({ kind: 'fixed', point: P('O') }, 'fO'), con({ kind: 'fixed', point: P('P1') }, 'f1'), con({ kind: 'symmetric', a: P('P1'), b: P('P2'), about: P('O') }, 's')],
  ), { dof: 0, status: 'fully' });

  // A, B fixed (4); C, D free (4); collinear 2 rows -> 2.
  check('collinear lines', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 15, 0.5), pt('D', 25, -0.2), line('L2', 'C', 'D')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'collinear', a: 'L2', b: 'L1' }, 'col')],
  ), { dof: 2, status: 'under' });

  // A fixed (2) of 4 vars -> 2.
  check('fixed point', sketch(
    [pt('A', 3, 4), pt('B', 10, 10), line('L', 'A', 'B')],
    [con({ kind: 'fixed', point: P('A') }, 'fA')],
  ), { dof: 2, status: 'under' });

  // Point to point: A fixed (2), B free (2), distance (1). 4 vars, 3 rows -> 1.
  check('distance point to point', sketch(
    [pt('A', 0, 0), pt('B', 3, 4)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'distance', a: P('B'), b: P('A'), value: 5 }, 'd')],
  ), { dof: 1, status: 'under' });

  // Point to line: A, B fixed (4); P free (2); distance (1). 6 vars, 5 rows -> 1.
  check('distance point to line', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B'), pt('P', 4, 3)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'distance', a: P('P'), line: 'L', value: 3 }, 'd')],
  ), { dof: 1, status: 'under' });

  // Line to line. Vars: A, B, C, D = 8. Rows: A fixed 2, B fixed 2, distance 1, implicit parallel 1 = 6 -> 2.
  check('distance between parallel lines', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 4), pt('D', 10, 4.5), line('L2', 'C', 'D')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'distance', a: 'L1', b: 'L2', value: 4 }, 'd')],
  ), { dof: 2, status: 'under' });

  // A fixed (2), B free (2), horizontal and vertical distance (2). 4 vars, 4 rows -> 0.
  check('horizontal and vertical distance', sketch(
    [pt('A', 0, 0), pt('B', 7, 9)],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'horizontalDistance', a: P('A'), b: P('B'), value: 12 }, 'h'), con({ kind: 'verticalDistance', a: P('A'), b: P('B'), value: 5 }, 'v')],
  ), { dof: 0, status: 'fully' });

  // Angle between lines (radians). A, B, C fixed (6); D free (2); angle (1). 8 vars, 7 rows -> 1.
  check('angle between lines', sketch(
    [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 0), pt('D', 4, 7), line('L2', 'C', 'D')],
    [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 3 }, 'ang')],
  ), { dof: 1, status: 'under' });

  // C fixed (2), r (1) -> 0.
  check('radius of a circle', sketch(
    [pt('C', 0, 0), circle('K', 'C', 4)],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'K', value: 7.5 }, 'r')],
  ), { dof: 0, status: 'fully' });

  check('diameter of a circle', sketch(
    [pt('C', 0, 0), circle('K', 'C', 4)],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'diameter', entity: 'K', value: 25 }, 'd')],
  ), { dof: 0, status: 'fully' });

  // Arc: C fixed (2) with arc 9 vars; rows: arc rules 4, C fixed 2, diameter 1 = 7 -> 2.
  check('diameter of an arc', sketch(
    [pt('C', 0, 0), pt('S', 3, 0), pt('E', 0, 3), arc('A', 'C', 'S', 'E')],
    [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'diameter', entity: 'A', value: 10 }, 'd')],
  ), { dof: 2, status: 'under' });
});
