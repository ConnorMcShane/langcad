// P8-07: the ellipse entity in the solver. An ellipse is a centre point plus a major radius, a minor radius and a rotation.
// Its three shape values are free variables with no equation, so they count toward DOF by rank (ADR-015). Constraints on an
// ellipse are out of scope, so none is tested here: a constraint that names one is refused by the existing kind checks.

import { describe, expect, test } from 'vitest';
import { solveSketch, VERIFY_TOL } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import { validateSketch, isValid } from '../src/validate';
import { applySolution } from '../src/apply';
import { createSolverClient } from '../src/client';
import { SolverHost } from '../src/host';
import { inProcess } from './endpoints';
import type { SketchEntity, SketchInput } from '../src/types';
import { con, line, pt, sketch } from './fixtures';

const modP = loadPlanegcs();
const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });

function ellipse(id: string, center: string, major: number, minor: number, rotation = 0, construction?: boolean): SketchEntity {
  return { id, kind: 'ellipse', center, majorRadius: major, minorRadius: minor, rotation, ...(construction ? { construction: true } : {}) };
}

describe('ellipse: DOF from the rank of the Jacobian', () => {
  test('a lone ellipse with a free centre: 2 centre variables and 3 shape variables, DOF 5', async () => {
    const s = sketch([pt('c', 10, 20), ellipse('e', 'c', 30, 12, 0.4)], []);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(5);
    expect(r.status).toBe('under');
    const m = r.mobility.find((x) => x.entityId === 'e')!;
    expect(m.freeDof).toBe(5);
    expect(m.movable).toBe(true);
  });

  test('fixing the centre leaves the three shape variables: DOF 3', async () => {
    const s = sketch([pt('c', 10, 20), ellipse('e', 'c', 30, 12, 0.4)], [con({ kind: 'fixed', point: P('c') }, 'fix')]);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(3);
    expect(r.mobility.find((x) => x.entityId === 'e')!.freeDof).toBe(3);
    expect(r.mobility.find((x) => x.entityId === 'c')!.freeDof).toBe(0);
  });

  test('a point constrained to a fixed distance from the centre shares rank with the centre, not with the shape', async () => {
    // Centre fixed, a point at distance 5 from it: the point has 1 DOF, the ellipse still has 3.
    const s = sketch(
      [pt('c', 0, 0), pt('q', 6, 0), ellipse('e', 'c', 30, 12)],
      [con({ kind: 'fixed', point: P('c') }, 'fix'), con({ kind: 'distance', a: P('c'), b: P('q'), value: 5 }, 'd')],
    );
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    // Variables: c (2), q (2), the shape (3) = 7. Rows: fixed c (2), distance (1). Rank 3, so DOF 4.
    expect(r.dof).toBe(4);
    expect(r.points.q!.x ** 2 + r.points.q!.y ** 2).toBeCloseTo(25, 6);
  });
});

describe('ellipse: the solved shape and the centre', () => {
  test('the shape comes back as drawn, and the centre is solved like a point', async () => {
    const s = sketch([pt('c', 10, 20), ellipse('e', 'c', 30, 12, 0.4)], [con({ kind: 'fixed', point: P('c') }, 'fix')]);
    const r = solveSketch(await modP, s);
    expect(r.ellipses.e).toEqual({ majorRadius: 30, minorRadius: 12, rotation: 0.4 });
    expect(r.points.c).toEqual({ x: 10, y: 20 });
    expect(r.residualMax).toBeLessThan(VERIFY_TOL);
  });

  test('a moved centre (a distance to a fixed point) carries the ellipse with it and keeps its radii', async () => {
    // The centre is pulled to 7 mm from a fixed point. The radii and rotation are not solved, so they are unchanged.
    const s = sketch(
      [pt('o', 0, 0), pt('c', 30, 0), ellipse('e', 'c', 9, 4, 1.1)],
      [con({ kind: 'fixed', point: P('o') }, 'fix'), con({ kind: 'distance', a: P('o'), b: P('c'), value: 7 }, 'd')],
    );
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(Math.hypot(r.points.c!.x, r.points.c!.y)).toBeCloseTo(7, 6);
    expect(r.ellipses.e).toEqual({ majorRadius: 9, minorRadius: 4, rotation: 1.1 });
  });

  test('applySolution writes the solved shape into a copy of the ellipse and leaves the input alone', async () => {
    const s = sketch([pt('c', 1, 2), ellipse('e', 'c', 5, 3, 0.2)], []);
    const r = solveSketch(await modP, s);
    const out = applySolution(s, r);
    const e = out.entities.find((x) => x.id === 'e')!;
    expect(e).toEqual({ id: 'e', kind: 'ellipse', center: 'c', majorRadius: 5, minorRadius: 3, rotation: 0.2 });
    expect(s.entities.find((x) => x.id === 'e')).toEqual(ellipse('e', 'c', 5, 3, 0.2));
  });

  test('a construction ellipse solves the same as a normal one', async () => {
    const s = sketch([pt('c', 0, 0), ellipse('e', 'c', 5, 2, 0, true)], []);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.ellipses.e!.majorRadius).toBe(5);
  });
});

describe('ellipse: validation names the fault', () => {
  const base = (e: SketchEntity, extra: SketchEntity[] = []): SketchInput => sketch([pt('c', 0, 0), ...extra, e], []);

  test('a zero or negative major radius is refused', () => {
    expect(isValid(validateSketch(base(ellipse('e', 'c', 0, 1))))).toBe(false);
    const d = validateSketch(base(ellipse('e', 'c', -2, 1)));
    expect(d.some((x) => x.code === 'invalid-value' && x.message.includes("'e'") && x.message.includes('major radius'))).toBe(true);
  });

  test('a minor radius larger than the major radius is refused by name', () => {
    const d = validateSketch(base(ellipse('e', 'c', 3, 4)));
    expect(d.some((x) => x.code === 'invalid-value' && x.message.includes('minor radius'))).toBe(true);
    expect(isValid(d)).toBe(false);
  });

  test('a non-finite rotation is refused', () => {
    expect(isValid(validateSketch(base(ellipse('e', 'c', 3, 2, Number.NaN))))).toBe(false);
  });

  test('a centre that is not a point is refused', () => {
    const s = sketch([line('l', 'a', 'b'), pt('a', 0, 0), pt('b', 1, 0), { id: 'e', kind: 'ellipse', center: 'l', majorRadius: 3, minorRadius: 2, rotation: 0 }], []);
    const d = validateSketch(s);
    expect(d.some((x) => x.code === 'invalid-reference' && x.message.includes("'l'"))).toBe(true);
  });

  test('a constraint that names an ellipse is refused, not solved', async () => {
    // A radius constraint on an ellipse: only circles and arcs have a radius here, so the constraint is refused by name.
    const s = sketch([pt('c', 0, 0), ellipse('e', 'c', 3, 2)], [con({ kind: 'radius', entity: 'e', value: 4 }, 'r')]);
    const d = validateSketch(s);
    expect(isValid(d)).toBe(false);
    expect(d.some((x) => x.code === 'invalid-combination' && x.constraintIds.includes('r'))).toBe(true);
  });

  test('a point selection that names an ellipse is refused', () => {
    const s = sketch([pt('c', 0, 0), ellipse('e', 'c', 3, 2), pt('q', 1, 1)], [con({ kind: 'coincident', a: P('e'), b: P('q') }, 'co')]);
    expect(isValid(validateSketch(s))).toBe(false);
  });
});

describe('ellipse: near-degenerate and mixed-scale geometry', () => {
  test('a very thin ellipse (minor 0.001 mm, major 1000 mm) solves and keeps its shape', async () => {
    const s = sketch([pt('c', 0, 0), ellipse('e', 'c', 1000, 0.001, 0.7)], [con({ kind: 'fixed', point: P('c') }, 'fix')]);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.ellipses.e!.minorRadius).toBeCloseTo(0.001, 12);
  });

  test('an ellipse with equal radii (a circle in shape) is allowed and reports DOF 5 with a free centre', async () => {
    const s = sketch([pt('c', 0, 0), ellipse('e', 'c', 4, 4)], []);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(5);
  });

  test('a sketch of 120 entities with an ellipse among chained lines solves, and its DOF counts the ellipse once', async () => {
    const entities: SketchEntity[] = [];
    const constraints = [];
    for (let i = 0; i < 60; i++) {
      entities.push(pt(`p${i}`, i * 2, (i % 2) * 0.5));
    }
    for (let i = 0; i < 59; i++) entities.push(line(`l${i}`, `p${i}`, `p${i + 1}`));
    entities.push(pt('c', 200, 200));
    for (let i = 0; i < 59; i++) {
      // A few extra points so the sketch has at least 120 entities.
      entities.push(pt(`q${i}`, 300 + i, 300));
    }
    entities.push(ellipse('e', 'c', 25, 10, 0.3));
    constraints.push(con({ kind: 'fixed', point: P('p0') }, 'fixp0'));
    const s = sketch(entities, constraints);
    expect(entities.length).toBeGreaterThanOrEqual(120);
    const r = solveSketch(await modP, s);
    expect(r.solved).toBe(true);
    expect(r.ellipses.e).toEqual({ majorRadius: 25, minorRadius: 10, rotation: 0.3 });
    // Variables: 120 points (240) and the ellipse's 3 shape values = 243. The one fixed point gives 2 rows. Rank 2, so DOF 241.
    expect(r.dof).toBe(241);
  });
});

describe('ellipse: the client round trip', () => {
  test('the solver client returns the ellipse shape to the caller', async () => {
    const mod = await modP;
    const client = createSolverClient(() => inProcess(new SolverHost(async () => mod)));
    const answer = await client.solve(sketch([pt('c', 0, 0), ellipse('e', 'c', 6, 2, 0.5)], [con({ kind: 'fixed', point: P('c') }, 'fix')]));
    expect(answer.ellipses.e).toEqual({ majorRadius: 6, minorRadius: 2, rotation: 0.5 });
    client.dispose();
  });
});
