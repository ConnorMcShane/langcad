// The interim solver accepts a sketch only when its stored geometry already satisfies every enabled constraint,
// and refuses anything else as SketchUnsupported. It never moves geometry.

import { describe, expect, it } from 'vitest';
import { isSketchUnsupported, type SolveRequest, type SolverConstraint, type SolverEntity } from '@cad/document';
import { InterimSketchSolver } from './interim-sketch-solver';

/** A 40 x 20 rectangle: points p1..p4, lines l1..l4. */
function rectangle(width = 40, height = 20): SolverEntity[] {
  return [
    { id: 'p1', kind: 'point', x: 0, y: 0 },
    { id: 'p2', kind: 'point', x: width, y: 0 },
    { id: 'p3', kind: 'point', x: width, y: height },
    { id: 'p4', kind: 'point', x: 0, y: height },
    { id: 'l1', kind: 'line', start: 'p1', end: 'p2' },
    { id: 'l2', kind: 'line', start: 'p2', end: 'p3' },
    { id: 'l3', kind: 'line', start: 'p3', end: 'p4' },
    { id: 'l4', kind: 'line', start: 'p4', end: 'p1' },
  ];
}

function req(entities: SolverEntity[], constraints: SolverConstraint[] = []): SolveRequest {
  return { entities, constraints };
}

async function refusal(p: Promise<unknown>): Promise<{ reason: string } | null> {
  try {
    await p;
    return null;
  } catch (err) {
    expect(isSketchUnsupported(err)).toBe(true);
    return { reason: (err as { reason: string }).reason };
  }
}

describe('InterimSketchSolver', () => {
  it('a sketch without constraints is accepted and returned as stored', async () => {
    const s = new InterimSketchSolver();
    const r = await s.solve(req(rectangle()));
    expect(r.status).toBe('solved');
    expect(r.points.p2).toEqual({ x: 40, y: 0 });
    expect(r.redundant).toEqual([]);
    expect(r.conflicting).toEqual([]);
    expect(s.accepted).toBe(1);
  });

  it('constraints the stored geometry satisfies are accepted, and the dof is an estimate from the counts', async () => {
    const s = new InterimSketchSolver();
    const constraints: SolverConstraint[] = [
      { id: 'c1', constraint: { kind: 'fixed', point: { entity: 'p1', point: 'self' } } },
      { id: 'c2', constraint: { kind: 'horizontal', line: 'l1' } },
      { id: 'c3', constraint: { kind: 'vertical', line: 'l2' } },
      { id: 'c4', constraint: { kind: 'horizontalDistance', a: { entity: 'p1', point: 'self' }, b: { entity: 'p2', point: 'self' }, value: 40 } },
      { id: 'c5', constraint: { kind: 'verticalDistance', a: { entity: 'p2', point: 'self' }, b: { entity: 'p3', point: 'self' }, value: 20 } },
      { id: 'c6', constraint: { kind: 'coincident', a: { entity: 'l1', point: 'end' }, b: { entity: 'p2', point: 'self' } } },
    ];
    const r = await s.solve(req(rectangle(), constraints));
    expect(r.status).toBe('solved');
    // 4 points = 8 unknowns; 2 + 1 + 1 + 1 + 1 + 2 = 8 equations: the estimate is 0.
    expect(r.dof).toBe(0);
    expect(r.mobility.p1).toBeGreaterThanOrEqual(0);
  });

  it('a constraint the stored geometry does not satisfy is refused, and nothing is moved', async () => {
    const s = new InterimSketchSolver();
    const entities = rectangle(41, 20);
    const refused = await refusal(s.solve(req(entities, [{ id: 'c1', constraint: { kind: 'horizontalDistance', a: { entity: 'p1', point: 'self' }, b: { entity: 'p2', point: 'self' }, value: 40 } }])));
    expect(refused?.reason).toContain('c1');
    expect(refused?.reason).toContain('not satisfied');
    expect(s.refused).toBe(1);
    // The request's own entities are untouched.
    expect(entities[1]).toMatchObject({ x: 41 });
  });

  it('a constraint kind the interim solver does not check is refused as unsupported, naming the kind', async () => {
    const s = new InterimSketchSolver();
    const refused = await refusal(s.solve(req(rectangle(), [{ id: 'c1', constraint: { kind: 'parallel', a: 'l1', b: 'l3' } }])));
    expect(refused?.reason).toBe('parallel constraints are not checked by the interim solver');
  });

  it('a radius or diameter is checked on the circle as stored', async () => {
    const s = new InterimSketchSolver();
    const circle: SolverEntity[] = [
      { id: 'c', kind: 'point', x: 20, y: 10 },
      { id: 'o', kind: 'circle', center: 'c', radius: 5 },
    ];
    await expect(s.solve(req(circle, [{ id: 'r', constraint: { kind: 'diameter', entity: 'o', value: 10 } }]))).resolves.toMatchObject({ status: 'solved' });
    const refused = await refusal(s.solve(req(circle, [{ id: 'r', constraint: { kind: 'radius', entity: 'o', value: 6 } }])));
    expect(refused?.reason).toContain('not satisfied');
    await expect(s.solve(req(circle)).then((r) => r.radii.o)).resolves.toBe(5);
  });

});
