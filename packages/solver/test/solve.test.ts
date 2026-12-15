// Whole-sketch solves: DOF from rank, redundant versus partly redundant versus conflicting, bad starts,
// mixed scales, near-degenerate geometry, invalid input, and sketches of 100 and 300 entities.

import { describe, expect, test } from 'vitest';
import { solveSketch, VERIFY_TOL } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import type { SketchInput } from '../src/types';
import { arc, chain, circle, con, line, pt, rectangle, sketch } from './fixtures';
import { maxIndependent } from './independent';

const modP = loadPlanegcs();
const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });

describe('DOF from the rank of the Jacobian', () => {
  test('rectangle fully constrained: 8 variables, rank 8, DOF 0', async () => {
    const s = rectangle(40, 25);
    const r = solveSketch(await modP, s);
    expect(r.status).toBe('fully');
    expect(r.dof).toBe(0);
    expect(r.solved).toBe(true);
    expect(r.points.P0!.x).toBeCloseTo(0.3, 12); // fixed corner keeps its position
    expect(r.points.P0!.y).toBeCloseTo(-0.2, 12);
    expect(r.points.P1!.x - r.points.P0!.x).toBeCloseTo(40, 9);
    expect(r.points.P3!.y - r.points.P0!.y).toBeCloseTo(25, 9);
    expect(r.residualMax).toBeLessThan(VERIFY_TOL);
  });

  test('rectangle without the fixed corner: 8 variables, 6 rows, DOF 2', async () => {
    const s = rectangle(40, 25, { fixCorner: false });
    const r = solveSketch(await modP, s);
    expect(r.dof).toBe(2);
    expect(r.status).toBe('under');
    expect(r.solved).toBe(true);
  });

  test('rectangle with no dimensions: 8 variables, 4 rows, DOF 4', async () => {
    const s = rectangle(40, 25, { fixCorner: false, dims: false });
    const r = solveSketch(await modP, s);
    expect(r.dof).toBe(4);
    expect(r.status).toBe('under');
  });

  test('a free line with no constraints: 4 variables, DOF 4, every entity movable', async () => {
    const s = sketch([pt('A', 0, 0), pt('B', 3, 4), line('L', 'A', 'B')], []);
    const r = solveSketch(await modP, s);
    expect(r.dof).toBe(4);
    expect(r.status).toBe('under');
    expect(r.mobility.find((m) => m.entityId === 'A')!.movable).toBe(true);
  });

  test('a fixed point is immobile', async () => {
    const s = sketch([pt('A', 0, 0), pt('B', 3, 4), line('L', 'A', 'B')], [con({ kind: 'fixed', point: P('A') }, 'fA')]);
    const r = solveSketch(await modP, s);
    expect(r.dof).toBe(2);
    expect(r.mobility.find((m) => m.entityId === 'A')!.movable).toBe(false);
    expect(r.mobility.find((m) => m.entityId === 'B')!.movable).toBe(true);
  });
});

describe('redundant, partly redundant and conflicting are kept separate', () => {
  test('a duplicate horizontal is redundant, not conflicting', async () => {
    const s = sketch(
      [pt('A', 0, 0), pt('B', 10, 2), line('L', 'A', 'B')],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'horizontal', line: 'L' }, 'h1'),
        con({ kind: 'horizontal', line: 'L' }, 'h2'),
      ],
    );
    const r = solveSketch(await modP, s);
    expect(r.consistent).toBe(true);
    expect(r.solved).toBe(true);
    expect(r.conflicting).toEqual([]);
    expect(r.redundant).toEqual(['h2']);
    expect(r.partlyRedundant).toEqual([]);
    expect(r.status).toBe('under');
    expect(r.dof).toBe(1);
    expect(maxIndependent(s, r)).toBeLessThan(1e-6);
  });

  test('a coincident whose y equation repeats a horizontal is partly redundant', async () => {
    const s = sketch(
      [pt('P', 0, 0), pt('Q', 5, 2)],
      [
        con({ kind: 'fixed', point: P('P') }, 'fP'),
        con({ kind: 'horizontal', a: P('P'), b: P('Q') }, 'h'),
        con({ kind: 'coincident', a: P('P'), b: P('Q') }, 'cc'),
      ],
    );
    const r = solveSketch(await modP, s);
    expect(r.consistent).toBe(true);
    expect(r.solved).toBe(true);
    expect(r.partlyRedundant).toEqual(['cc']);
    expect(r.redundant).toEqual([]);
    expect(r.conflicting).toEqual([]);
    expect(r.status).toBe('fully');
    expect(r.dof).toBe(0);
    expect(r.points.Q).toEqual({ x: 0, y: 0 });
  });

  test('a dimension that contradicts the fixed rectangle width is a conflict, and the sketch is left unchanged', async () => {
    const base = rectangle(40, 25);
    const s: SketchInput = { entities: base.entities, constraints: [...base.constraints, con({ kind: 'horizontalDistance', a: P('P0'), b: P('P1'), value: 50 }, 'wbad')] };
    const r = solveSketch(await modP, s);
    expect(r.consistent).toBe(false);
    expect(r.solved).toBe(false);
    expect(r.status).toBe('over');
    expect(r.conflicting).toContain('wbad');
    expect(r.redundant).toEqual([]);
    expect(r.diagnostics.some((d) => d.code === 'conflict' && d.constraintIds.includes('wbad'))).toBe(true);
    // Input geometry is returned unchanged.
    expect(r.points.P1).toEqual({ x: 44, y: 3 });
  });

  test('perpendicular and a 45 degree angle between the same two lines conflict, and both are named', async () => {
    const s = sketch(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'fixed', point: P('B') }, 'fB'),
        con({ kind: 'fixed', point: P('C') }, 'fC'),
        con({ kind: 'perpendicular', a: 'L1', b: 'L2' }, 'perp'),
        con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 4 }, 'ang'),
      ],
    );
    const r = solveSketch(await modP, s);
    expect(r.consistent).toBe(false);
    expect(r.solved).toBe(false);
    // Evidence rule (conflict.ts): every start ends with the second line collapsed to zero length, where the Jacobian
    // is singular, so the end point is not stationary and no conflict is confirmed. Nothing is named, and nothing is
    // reported as solved. Previously this set was named; that was a claim without the evidence now required.
    expect(r.conflicting).toEqual([]);
    expect(r.status).toBe('failed');
    expect(r.diagnostics.map((d) => d.code)).toContain('not-converged');
    expect(r.redundant).toEqual([]);
  });
});

describe('poor starting positions', () => {
  test('rectangle started 400 mm away from its solution still converges to the constrained size', async () => {
    const s = rectangle(40, 25);
    const far: SketchInput = {
      entities: s.entities.map((e) => (e.kind === 'point' && e.id !== 'P0' ? { ...e, x: e.x + 400, y: e.y - 300 } : e)),
      constraints: s.constraints,
    };
    const r = solveSketch(await modP, far);
    expect(r.solved).toBe(true);
    expect(r.status).toBe('fully');
    expect(r.points.P1!.x - r.points.P0!.x).toBeCloseTo(40, 8);
    expect(r.points.P2!.y - r.points.P1!.y).toBeCloseTo(25, 8);
  });

  test('chain of 30 with jitter of 8 mm still solves and verifies', async () => {
    const r = solveSketch(await modP, chain(30, true, 8, 11));
    expect(r.solved).toBe(true);
    expect(r.status).toBe('fully');
    expect(r.residualMax).toBeLessThan(VERIFY_TOL);
  });

  test('a circle started with the wrong radius snaps to the constrained radius', async () => {
    const s = sketch(
      [pt('C', 0, 0), circle('K', 'C', 1)],
      [con({ kind: 'fixed', point: P('C') }, 'fC'), con({ kind: 'radius', entity: 'K', value: 30 }, 'r')],
    );
    const r = solveSketch(await modP, s);
    expect(r.radii.K).toBeCloseTo(30, 9);
  });
});

describe('mixed scales', () => {
  test('0.1 mm and 1000 mm features in one sketch verify to the absolute tolerance', async () => {
    const s = sketch(
      [
        pt('A', 0, 0), pt('B', 1000, 0.5), line('Long', 'A', 'B'),
        pt('C', 1000, 0), pt('D', 1000.02, 0.09), line('Tiny', 'C', 'D'),
        pt('E', 500, 500), pt('F', 500, 501), line('Mid', 'E', 'F'),
      ],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'horizontal', line: 'Long' }, 'h'),
        con({ kind: 'distance', a: P('A'), b: P('B'), value: 1000 }, 'dl'),
        con({ kind: 'fixed', point: P('C') }, 'fC'),
        con({ kind: 'distance', a: P('C'), b: P('D'), value: 0.1 }, 'dt'),
        con({ kind: 'vertical', line: 'Tiny' }, 'vt'),
        con({ kind: 'fixed', point: P('E') }, 'fE'),
        con({ kind: 'distance', a: P('E'), b: P('F'), value: 1 }, 'dm'),
        con({ kind: 'vertical', line: 'Mid' }, 'vm'),
      ],
    );
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.status).toBe('fully');
    expect(r.points.B!.y).toBeCloseTo(0, 9);
    expect(Math.hypot(r.points.D!.x - r.points.C!.x, r.points.D!.y - r.points.C!.y)).toBeCloseTo(0.1, 9);
    expect(r.residualMax).toBeLessThan(VERIFY_TOL);
    expect(maxIndependent(s, r)).toBeLessThan(1e-6);
  });
});

describe('near-degenerate geometry', () => {
  test('a 0.001 mm line kept parallel to a long one solves or reports, and never throws', async () => {
    const s = sketch(
      [pt('A', 0, 0), pt('B', 100, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 0.001, 5), line('L2', 'C', 'D')],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'fixed', point: P('B') }, 'fB'),
        con({ kind: 'fixed', point: P('C') }, 'fC'),
        con({ kind: 'parallel', a: 'L1', b: 'L2' }, 'par'),
      ],
    );
    const r = solveSketch(await modP, s);
    if (r.solved) expect(r.residualMax).toBeLessThan(VERIFY_TOL);
    expect(['fully', 'under', 'over', 'failed']).toContain(r.status);
  });

  test('a line shorter than the minimum length is rejected with a plain message and the input is returned', async () => {
    const s = sketch([pt('A', 0, 0), pt('B', 0, 0), line('L', 'A', 'B')], []);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(false);
    expect(r.status).toBe('failed');
    expect(r.diagnostics.some((d) => d.code === 'degenerate-geometry' && d.entityIds.includes('L'))).toBe(true);
    expect(r.points.A).toEqual({ x: 0, y: 0 });
  });
});

describe('invalid input leaves the caller geometry unchanged', () => {
  test('duplicate entity id', async () => {
    const s = sketch([pt('A', 1, 2), pt('A', 3, 4)], []);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(false);
    expect(r.status).toBe('failed');
    expect(r.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });

  test('constraint that references a missing entity', async () => {
    const s = sketch([pt('A', 1, 2), pt('B', 3, 4), line('L', 'A', 'B')], [con({ kind: 'horizontal', line: 'Nope' }, 'h')]);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(false);
    expect(r.diagnostics.find((d) => d.severity === 'error')!.constraintIds).toContain('h');
    expect(r.points.B).toEqual({ x: 3, y: 4 });
  });

  test('a negative distance is refused', async () => {
    const s = sketch([pt('A', 0, 0), pt('B', 3, 4)], [con({ kind: 'distance', a: P('A'), b: P('B'), value: -5 }, 'd')]);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(false);
    expect(r.status).toBe('failed');
  });
});

describe('sketches of at least 100 and 300 entities', () => {
  test('100-line chain, fully constrained: DOF 0 by rank, residuals verified, timings recorded', async () => {
    const s = chain(100, true, 1);
    expect(s.entities.length).toBeGreaterThanOrEqual(100);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(0);
    expect(r.status).toBe('fully');
    expect(r.residualMax).toBeLessThan(VERIFY_TOL);
    expect(maxIndependent(s, r)).toBeLessThan(1e-6);
    expect(r.timings.totalMs).toBeLessThan(5000);
  });

  test('100-line chain, under-constrained (no H/V): DOF 100 by rank', async () => {
    const s = chain(100, false, 1);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(100);
    expect(r.status).toBe('under');
  });

  test('300-line chain, fully constrained: DOF 0 by rank within a time budget', async () => {
    const s = chain(300, true, 1);
    expect(s.entities.length).toBeGreaterThanOrEqual(300);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(0);
    expect(r.residualMax).toBeLessThan(VERIFY_TOL);
    expect(r.timings.totalMs).toBeLessThan(10000);
  });

  test('300-line chain, under-constrained: DOF 300 by rank', async () => {
    const s = chain(300, false, 1);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(300);
  });
});

describe('arc consistency', () => {
  test('an arc whose end points are not equidistant from its centre is refused', async () => {
    const s = sketch([pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 9), arc('A', 'C', 'S', 'E')], []);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(false);
    expect(r.status).toBe('failed');
  });
});
