// The internal flag of a tangent constraint is derived from the stored geometry when the request does not carry one:
// two radial curves touch internally when their centres are closer than the larger radius (|r1 - r2| = centre distance
// for an internal tangent, r1 + r2 for an external one). The derived flag is part of the request, so the same stored
// geometry always gives the same request.

import { describe, expect, it } from 'vitest';
import type { SolverEntity } from '../src/contracts/solver';
import type { SketchSolver, SolveRequest, SolveResult } from '../src/contracts/solver';
import { Regenerator } from '../src/regen';
import { tangentIsInternal } from '../src/regen/features';
import { emptyDocument } from '../src/samples/block-part';
import { FakeKernel } from '../src/testing/fake-kernel';
import type { ModelDocument } from '../src/schema/types';

/** Records every request, and answers each with its own stored points, so the sketch solves unchanged. */
class RecordingSolver implements SketchSolver {
  readonly requests: SolveRequest[] = [];
  async solve(req: SolveRequest): Promise<SolveResult> {
    this.requests.push(req);
    const points: Record<string, { x: number; y: number }> = {};
    const radii: Record<string, number> = {};
    for (const e of req.entities) {
      if (e.kind === 'point') points[e.id] = { x: e.x, y: e.y };
      if (e.kind === 'circle') radii[e.id] = e.radius;
    }
    return { status: 'solved', dof: 0, points, radii, redundant: [], conflicting: [], diagnostics: [], mobility: {} };
  }
  async dispose(): Promise<void> {
    /* nothing to release */
  }
}

/** One sketch: a radius-5 circle at the origin and a radius-2 circle 3 mm away, tangent to it from inside. */
function tangentSketch(): ModelDocument {
  const d = emptyDocument();
  return {
    ...d,
    features: [
      {
        id: 'ts',
        name: 'Tangent test',
        kind: 'sketch',
        suppressed: false,
        plane: { kind: 'origin', plane: 'XY' },
        entities: [
          { id: 'p0', kind: 'point', x: 0, y: 0 },
          { id: 'p1', kind: 'point', x: 3, y: 0 },
          { id: 'c0', kind: 'circle', center: 'p0', radius: 5 },
          { id: 'c1', kind: 'circle', center: 'p1', radius: 2 },
        ],
        constraints: [{ id: 'k_t', enabled: true, constraint: { kind: 'tangent', a: 'c0', b: 'c1' } }],
      },
    ],
  } as ModelDocument;
}


const P = (id: string, x: number, y: number): SolverEntity => ({ id, kind: 'point', x, y });

describe('tangentIsInternal: derived from the stored geometry', () => {
  it('a circle drawn inside another (centre distance 3, radii 5 and 2) is internal', () => {
    const e: SolverEntity[] = [P('p0', 0, 0), P('p1', 3, 0), { id: 'big', kind: 'circle', center: 'p0', radius: 5 }, { id: 'sm', kind: 'circle', center: 'p1', radius: 2 }];
    expect(tangentIsInternal(e, 'big', 'sm')).toBe(true);
    expect(tangentIsInternal(e, 'sm', 'big')).toBe(true);
  });

  it('two circles side by side (centre distance 7, radii 5 and 2) are external', () => {
    const e: SolverEntity[] = [P('p0', 0, 0), P('p1', 7, 0), { id: 'big', kind: 'circle', center: 'p0', radius: 5 }, { id: 'sm', kind: 'circle', center: 'p1', radius: 2 }];
    expect(tangentIsInternal(e, 'big', 'sm')).toBe(false);
  });

  it('a circle and an arc: the arc radius is its start point distance from its centre (inside: true)', () => {
    const e: SolverEntity[] = [
      P('p0', 0, 0),
      P('p1', 3, 0),
      P('pa', 5, 0),
      P('pe', 3, 2),
      { id: 'big', kind: 'circle', center: 'p0', radius: 5 },
      { id: 'arc', kind: 'arc', center: 'p1', start: 'pa', end: 'pe' },
    ];
    expect(tangentIsInternal(e, 'big', 'arc')).toBe(true);
  });

  it('an arc inside an arc is internal, and an arc outside an arc is external', () => {
    const inside: SolverEntity[] = [
      P('p0', 0, 0),
      P('pa', 5, 0),
      P('pb', 0, 5),
      P('p1', 3, 0),
      P('qs', 5, 0),
      P('qe', 3, 2),
      { id: 'A', kind: 'arc', center: 'p0', start: 'pa', end: 'pb' },
      { id: 'B', kind: 'arc', center: 'p1', start: 'qs', end: 'qe' },
    ];
    expect(tangentIsInternal(inside, 'A', 'B')).toBe(true);
    const outside: SolverEntity[] = inside.map((e) => (e.id === 'p1' ? P('p1', 7, 0) : e.id === 'qs' ? P('qs', 9, 0) : e.id === 'qe' ? P('qe', 7, 2) : e));
    expect(tangentIsInternal(outside, 'A', 'B')).toBe(false);
  });

  it('curves that are not radial (a line) have no derived flag: the solver keeps its default', () => {
    const e: SolverEntity[] = [P('p0', 0, 0), P('p1', 3, 0), { id: 'l', kind: 'line', start: 'p0', end: 'p1' }, { id: 'sm', kind: 'circle', center: 'p1', radius: 2 }];
    expect(tangentIsInternal(e, 'l', 'sm')).toBeUndefined();
  });

  it('an unknown id has no derived flag', () => {
    expect(tangentIsInternal([], 'x', 'y')).toBeUndefined();
  });
});

describe('the sketch request carries the derived internal flag', () => {
  it('a tangent between a circle and the circle inside it is sent with internal true, and the sketch is solved', async () => {
    const solver = new RecordingSolver();
    const run = await new Regenerator({ kernel: new FakeKernel(), solver }).regenerate(tangentSketch(), { generation: 1 });
    const sent = solver.requests[0]!.constraints.find((c) => c.id === 'k_t')!;
    expect(sent.constraint).toEqual({ kind: 'tangent', a: 'c0', b: 'c1', internal: true });
    expect(run.current.features.get('ts')).toMatchObject({ state: 'ok' });
  });
});
