// P3-03: the everyday dimensions. Point to line, distance between parallel lines, and the sketch origin.
// Every expected position below is worked out by hand in the comment above its test, not taken from the solver.
// Each case checks the residuals against the independent evaluation (maxIndependent) and the DOF from the rank.

import { describe, expect, test } from 'vitest';
import { solveSketch } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import { SKETCH_ORIGIN_ID } from '../src/types';
import type { PointSel, SketchInput, SolveResult } from '../src/types';
import { circle, con, line, pt, sketch } from './fixtures';
import { maxIndependent } from './independent';

const modP = loadPlanegcs();

const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self'): PointSel => ({ entity, point });
const ORIGIN = P(SKETCH_ORIGIN_ID);

async function run(s: SketchInput, previous?: SketchInput): Promise<SolveResult> {
  const r = solveSketch(await modP, s, previous ? { previous } : {});
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.solved).toBe(true);
  expect(r.residualMax).toBeLessThan(1e-6);
  expect(maxIndependent(s, r)).toBeLessThan(1e-6);
  return r;
}

function near(actual: number, want: number, what: string): void {
  expect(Math.abs(actual - want), `${what}: got ${actual}, want ${want}`).toBeLessThan(1e-6);
}

describe('sketch origin', () => {
  // P starts at (20, 30). Horizontal distance from the origin 30 gives x = 30; vertical distance 40 gives y = 40.
  // Two variables, two rows: 0 DOF. The origin itself adds two variables and two implicit rows, so it cancels.
  test('a point at 30 and 40 from the origin along the two axes', async () => {
    const s = sketch(
      [pt('P', 20, 30)],
      [
        con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 30 }, 'hd'),
        con({ kind: 'verticalDistance', a: ORIGIN, b: P('P'), value: 40 }, 'vd'),
      ],
    );
    const r = await run(s);
    near(r.points.P!.x, 30, 'P.x');
    near(r.points.P!.y, 40, 'P.y');
    expect(r.dof).toBe(0);
    expect(r.status).toBe('fully');
    expect(r.points[SKETCH_ORIGIN_ID]).toBeUndefined();
  });

  // The distance 50 from the origin is implied by 30 and 40 (30^2 + 40^2 = 50^2), so it is redundant, not a conflict.
  test('a distance from the origin that the axes already fix is redundant', async () => {
    const s = sketch(
      [pt('P', 20, 30)],
      [
        con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 30 }, 'hd'),
        con({ kind: 'verticalDistance', a: ORIGIN, b: P('P'), value: 40 }, 'vd'),
        con({ kind: 'distance', a: ORIGIN, b: P('P'), value: 50 }, 'dd'),
      ],
    );
    const r = await run(s);
    expect(r.status).toBe('fully');
    expect(r.conflicting).toEqual([]);
    expect(r.redundant).toEqual(['dd']);
    near(r.points.P!.x, 30, 'P.x');
    near(r.points.P!.y, 40, 'P.y');
  });

  // Horizontal to the origin puts P on the x axis (y = 0). P starts at (5, 3); horizontal distance 12 gives x = 12.
  test('a point on the sketch x axis, placed at 12 mm from the origin', async () => {
    const s = sketch(
      [pt('P', 5, 3)],
      [
        con({ kind: 'horizontal', a: ORIGIN, b: P('P') }, 'hz'),
        con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 12 }, 'hd'),
      ],
    );
    const r = await run(s);
    near(r.points.P!.x, 12, 'P.x');
    near(r.points.P!.y, 0, 'P.y');
    expect(r.dof).toBe(0);
  });

  // Vertical to the origin puts P on the y axis (x = 0). P starts at (4, 6); vertical distance 7 gives y = 7.
  test('a point on the sketch y axis, placed at 7 mm from the origin', async () => {
    const s = sketch(
      [pt('P', 4, 6)],
      [
        con({ kind: 'vertical', a: ORIGIN, b: P('P') }, 'vt'),
        con({ kind: 'verticalDistance', a: ORIGIN, b: P('P'), value: 7 }, 'vd'),
      ],
    );
    const r = await run(s);
    near(r.points.P!.x, 0, 'P.x');
    near(r.points.P!.y, 7, 'P.y');
    expect(r.dof).toBe(0);
  });

  // A user fixed point on the origin repeats the origin's own fix, so the user constraint is the redundant one.
  test('fixing the origin again is redundant, and the origin is not reported', async () => {
    const s = sketch(
      [pt('P', 3, 4)],
      [
        con({ kind: 'fixed', point: ORIGIN }, 'fo'),
        con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 3 }, 'hd'),
        con({ kind: 'verticalDistance', a: ORIGIN, b: P('P'), value: 4 }, 'vd'),
      ],
    );
    const r = await run(s);
    expect(r.redundant).toEqual(['fo']);
    expect(r.status).toBe('fully');
    expect(Object.keys(r.points)).toEqual(['P']);
  });

  // A sketch that does not use the origin has the same DOF as before the origin existed: 2 points, 1 fixed, 1 free.
  test('without the origin in use, the DOF are unchanged', async () => {
    const s = sketch([pt('P', 3, 4)], [con({ kind: 'fixed', point: P('P') }, 'f')]);
    const r = await run(s);
    expect(r.dof).toBe(0);
    expect(r.points[SKETCH_ORIGIN_ID]).toBeUndefined();
  });

  // A disabled constraint that names the origin does not create it: P keeps its 2 free DOF.
  test('a disabled constraint on the origin does not add a point', async () => {
    const s = sketch(
      [pt('P', 3, 4)],
      [con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 3 }, 'hd', false)],
    );
    const r = await run(s);
    expect(r.dof).toBe(2);
    expect(r.inactive).toEqual(['hd']);
  });
});

describe('point to line distance', () => {
  // Line L is the x axis from (0,0) to (100,0), both ends fixed. P starts at (30, 7), above the line.
  // Distance 10 from L and horizontal distance 30 from the origin: y = 10 on the side P was on (+), x = 30.
  const base = (y0: number, value: number, idPrefix = 'a'): SketchInput =>
    sketch(
      [pt('A', 0, 0), pt('B', 100, 0), line('L', 'A', 'B'), pt('P', 30, y0)],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'fixed', point: P('B') }, 'fB'),
        con({ kind: 'distance', a: P('P'), line: 'L', value }, `${idPrefix}pl`),
        con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 30 }, 'hx'),
      ],
    );

  test('P above the line lands 10 mm above it', async () => {
    const r = await run(base(7, 10));
    near(r.points.P!.x, 30, 'P.x');
    near(r.points.P!.y, 10, 'P.y');
    expect(r.dof).toBe(0);
    expect(r.status).toBe('fully');
  });

  // P starts 7 mm below the line. Distance 10 keeps it below: y = -10, not +10. The side does not flip.
  test('P below the line stays below it', async () => {
    const r = await run(base(-7, 10));
    near(r.points.P!.y, -10, 'P.y');
    near(r.points.P!.x, 30, 'P.x');
  });

  // Same sketch, the value changed from 10 to 20 from the solved position. P was at (30, 10); it goes to (30, 20).
  test('changing 10 to 20 moves P away on the same side', async () => {
    const at10 = await run(base(7, 10));
    const r = await run(base(at10.points.P!.y, 20), base(7, 10));
    near(r.points.P!.y, 20, 'P.y at 20');
  });

  test('the same change from below stays below: -10 to -20', async () => {
    const at10 = await run(base(-7, 10));
    const r = await run(base(at10.points.P!.y, 20), base(-7, 10));
    near(r.points.P!.y, -20, 'P.y below at 20');
  });

  // Zero follows the existing rule for distances in the solver: 0 is allowed, and the point lands on the line.
  test('distance 0 puts the point on the line', async () => {
    const r = await run(base(7, 0));
    near(r.points.P!.y, 0, 'P.y on line');
  });

  // Negative distances are invalid, as for every other distance.
  test('a negative distance is refused as an invalid value, and names the constraint', async () => {
    const r = solveSketch(await modP, base(7, -5));
    const bad = r.diagnostics.find((d) => d.code === 'invalid-value');
    expect(bad?.constraintIds).toEqual(['apl']);
    expect(r.solved).toBe(false);
  });

  // A circle centre 10 mm from the left edge (x = 0) and 15 mm from the bottom edge (y = 0) of a 100 x 60 rectangle.
  // The centre starts at (12, 20), inside, on the + side of both edges. Left edge D->A is vertical (going down),
  // bottom edge A->B is along +x. Signed distances are positive on the inside, so x = 10 and y = 15. Radius 5 is
  // fixed by a diameter of 10, so the circle is fully determined: 0 DOF.
  const rectWithCircle = (leftValue: number, bottomValue: number): SketchInput =>
    sketch(
      [
        pt('A', 0, 0), pt('B', 100, 0), pt('C', 100, 60), pt('D', 0, 60),
        line('bottom', 'A', 'B'), line('right', 'B', 'C'), line('top', 'C', 'D'), line('left', 'D', 'A'),
        pt('K0', 12, 20), circle('K', 'K0', 5),
      ],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'fixed', point: P('B') }, 'fB'),
        con({ kind: 'fixed', point: P('C') }, 'fC'),
        con({ kind: 'fixed', point: P('D') }, 'fD'),
        con({ kind: 'distance', a: P('K', 'center'), line: 'left', value: leftValue }, 'hl'),
        con({ kind: 'distance', a: P('K', 'center'), line: 'bottom', value: bottomValue }, 'hb'),
        con({ kind: 'diameter', entity: 'K', value: 10 }, 'dia'),
      ],
    );

  test('a hole 10 mm from the left edge and 15 mm from the bottom edge', async () => {
    const r = await run(rectWithCircle(10, 15));
    near(r.points.K0!.x, 10, 'centre x');
    near(r.points.K0!.y, 15, 'centre y');
    expect(r.dof).toBe(0);
    expect(r.status).toBe('fully');
  });

  // Changing the left distance from 10 to 20 moves the centre to x = 20 and keeps y = 15.
  test('changing 10 to 20 moves the hole to x = 20 and keeps y = 15', async () => {
    const r = await run(rectWithCircle(20, 15), rectWithCircle(10, 15));
    near(r.points.K0!.x, 20, 'centre x at 20');
    near(r.points.K0!.y, 15, 'centre y stays');
  });

  // A point distance from a line that the rectangle already fixes is redundant, not a conflict: the bottom edge is
  // at y = 0 and the centre is at y = 15, so a second distance of 15 from the bottom edge is the same row.
  test('the same distance from the same line, stated twice, is redundant', async () => {
    const s = rectWithCircle(10, 15);
    const again = sketch([...s.entities], [...s.constraints, con({ kind: 'distance', a: P('K', 'center'), line: 'bottom', value: 15 }, 'hb2')]);
    const r = await run(again);
    expect(r.status).toBe('fully');
    expect(r.redundant).toEqual(['hb2']);
  });

  // The same point and line with two different values cannot both hold: the size rule proves the conflict and names both.
  test('two different distances from one point to one line conflict, and both are named', async () => {
    const s = rectWithCircle(10, 15);
    const clash = sketch([...s.entities], [...s.constraints, con({ kind: 'distance', a: P('K', 'center'), line: 'bottom', value: 16 }, 'hb3')]);
    const r = solveSketch(await modP, clash);
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['hb', 'hb3']);
  });
});

describe('distance between two parallel lines', () => {
  // Bottom line L1 is A(0,0) to B(100,0), fixed. Top line L2 is C to D, with C under the vertical of A and D under the
  // vertical of B, so C.x = 0 and D.x = 100. C starts at (0, 38) and D at (100, 44), so L2 is tilted at the start.
  // distance(L1, L2) = 40 makes L2 parallel to L1 and puts its start C 40 above L1: C = (0, 40). Parallel then puts
  // D at y = 40 too. Two unknowns (C.y, D.y) and two rows (parallel, distance): 0 DOF.
  const strip = (value: number, extra: SketchInput['constraints'] = []): SketchInput =>
    sketch(
      [
        pt('A', 0, 0), pt('B', 100, 0), line('L1', 'A', 'B'),
        pt('C', 0, 38), pt('D', 100, 44), line('L2', 'C', 'D'),
      ],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'horizontalDistance', a: P('A'), b: P('B'), value: 100 }, 'wB'),
        con({ kind: 'horizontal', line: 'L1' }, 'hL1'),
        con({ kind: 'vertical', a: P('A'), b: P('C') }, 'vC'),
        con({ kind: 'vertical', a: P('B'), b: P('D') }, 'vD'),
        con({ kind: 'distance', a: 'L1', b: 'L2', value }, 'dbl'),
        ...extra,
      ],
    );

  test('two parallel edges 40 mm apart', async () => {
    const r = await run(strip(40));
    near(r.points.C!.x, 0, 'C.x');
    near(r.points.C!.y, 40, 'C.y');
    near(r.points.D!.x, 100, 'D.x');
    near(r.points.D!.y, 40, 'D.y');
    expect(r.dof).toBe(0);
    expect(r.status).toBe('fully');
  });

  // The same measure with an explicit parallel: the implicit parallel is not added twice, and the result is the same.
  test('with an explicit parallel as well, the result is the same and nothing is redundant', async () => {
    const r = await run(strip(40, [con({ kind: 'parallel', a: 'L1', b: 'L2' }, 'par')]));
    near(r.points.C!.y, 40, 'C.y');
    near(r.points.D!.y, 40, 'D.y');
    expect(r.dof).toBe(0);
    expect(r.redundant).toEqual([]);
    expect(r.partlyRedundant).toEqual([]);
  });

  // A changed value moves both edges: 40 to 25 gives C.y = D.y = 25.
  test('changing 40 to 25 moves the top edge down to 25', async () => {
    const r = await run(strip(25), strip(40));
    near(r.points.C!.y, 25, 'C.y at 25');
    near(r.points.D!.y, 25, 'D.y at 25');
  });

  // An existing size that already fixes the distance from the start of L2 to L1: C is 40 above L1 by the point to line
  // size 'cl', stated after 'dbl'. Its row is the distance row of 'dbl', so 'cl' is redundant as a whole.
  test('a point-to-line size that repeats a line distance is redundant', async () => {
    const r = await run(strip(40, [con({ kind: 'distance', a: P('C'), line: 'L1', value: 40 }, 'cl')]));
    expect(r.status).toBe('fully');
    expect(r.conflicting).toEqual([]);
    expect(r.redundant).toEqual(['cl']);
    expect(r.partlyRedundant).toEqual([]);
    near(r.points.C!.y, 40, 'C.y');
  });

  // The same point and line with 30 and 40 cannot both hold: a proved conflict naming both sizes.
  test('an existing point-to-line size that disagrees with the line distance is a conflict', async () => {
    const r = solveSketch(await modP, strip(40, [con({ kind: 'distance', a: P('C'), line: 'L1', value: 30 }, 'cl')]));
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['cl', 'dbl']);
  });

  // Parallel lines make no angle. An angle of 10 degrees between L1 and L2 contradicts the line distance, which needs
  // them parallel. The direction rule proves it and names the two constraints.
  test('an angle that makes the lines not parallel contradicts the distance between them', async () => {
    const r = solveSketch(await modP, strip(40, [con({ kind: 'angle', a: 'L1', b: 'L2', value: (10 * Math.PI) / 180 }, 'ang')]));
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['ang', 'dbl']);
  });
});

describe('point on curve and collinear, as the solver already has them', () => {
  // A point 10 mm from the origin on the circle of radius 10 centred on the origin. The point is on the circle.
  test('a point on a circle that is centred on the origin is consistent with the origin', async () => {
    const s = sketch(
      [pt('K0', 0, 0), circle('K', 'K0', 10), pt('P', 6, 9)],
      [
        con({ kind: 'fixed', point: P('K0') }, 'fK'),
        con({ kind: 'radius', entity: 'K', value: 10 }, 'rK'),
        con({ kind: 'coincident', a: P('P'), curve: 'K' }, 'on'),
        con({ kind: 'horizontalDistance', a: ORIGIN, b: P('P'), value: 6 }, 'hx'),
      ],
    );
    const r = await run(s);
    near(r.points.P!.x, 6, 'P.x');
    near(r.points.P!.y, 8, 'P.y');
    expect(r.status).toBe('fully');
  });
});
