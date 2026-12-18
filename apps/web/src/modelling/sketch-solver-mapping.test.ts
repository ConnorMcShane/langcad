// The mapping between the document's sketch contract and the solver package, in both directions. Pure: no solver is run.
// Every entity and constraint kind of the contract is mapped by name; a kind the solver cannot express is refused.

import { describe, expect, it } from 'vitest';
import { isSketchUnsupported, type SolveRequest, type SolverConstraint, type SolverConstraintKind, type SolverEntity } from '@cad/document';
import type { SolveResult as SolverResult } from '@cad/solver';
import { fromSolverResult, toSolverSketch } from './sketch-solver-mapping';

const A = { entity: 'a', point: 'self' } as const;
const B = { entity: 'b', point: 'self' } as const;

/** A request with one entity of every kind, and one constraint of every kind, all with distinct ids. */
function everyKind(): SolveRequest {
  const entities: SolverEntity[] = [
    { id: 'a', kind: 'point', x: 0, y: 0 },
    { id: 'b', kind: 'point', x: 10, y: 0 },
    { id: 'c', kind: 'point', x: 5, y: 5, construction: true },
    { id: 'l1', kind: 'line', start: 'a', end: 'b' },
    { id: 'l2', kind: 'line', start: 'b', end: 'c' },
    { id: 'o', kind: 'point', x: 0, y: 20 },
    { id: 'circ', kind: 'circle', center: 'o', radius: 5 },
    { id: 'arc', kind: 'arc', center: 'o', start: 'a', end: 'b' },
    { id: 'spl', kind: 'spline', controlPoints: ['a', 'b', 'c'] },
  ];
  const kinds: SolverConstraintKind[] = [
    { kind: 'coincident', a: A, b: B },
    { kind: 'horizontal', line: 'l1' },
    { kind: 'vertical', line: 'l2' },
    { kind: 'parallel', a: 'l1', b: 'l2' },
    { kind: 'perpendicular', a: 'l1', b: 'l2' },
    { kind: 'tangent', a: 'l1', b: 'circ' },
    { kind: 'equal', a: 'l1', b: 'l2' },
    { kind: 'concentric', a: 'circ', b: 'arc' },
    { kind: 'midpoint', point: { entity: 'c', point: 'self' }, line: 'l1' },
    { kind: 'symmetric', a: A, b: B, about: 'l1' },
    { kind: 'collinear', a: 'l1', b: 'l2' },
    { kind: 'fixed', point: A },
    { kind: 'distance', a: A, b: B, value: 10 },
    { kind: 'horizontalDistance', a: A, b: B, value: 10 },
    { kind: 'verticalDistance', a: A, b: { entity: 'c', point: 'self' }, value: 5 },
    { kind: 'angle', a: 'l1', b: 'l2', value: Math.PI / 2 },
    { kind: 'radius', entity: 'circ', value: 5 },
    { kind: 'diameter', entity: 'circ', value: 10 },
  ];
  return { entities, constraints: kinds.map((constraint, i) => ({ id: `k${i + 1}`, constraint })) };
}

describe('toSolverSketch: the request becomes the solver input, id for id', () => {
  it('maps every entity kind with its id and fields, and keeps the construction flag', () => {
    const sketch = toSolverSketch(everyKind());
    expect(sketch.entities).toEqual([
      { id: 'a', kind: 'point', x: 0, y: 0 },
      { id: 'b', kind: 'point', x: 10, y: 0 },
      { id: 'c', kind: 'point', x: 5, y: 5, construction: true },
      { id: 'l1', kind: 'line', start: 'a', end: 'b' },
      { id: 'l2', kind: 'line', start: 'b', end: 'c' },
      { id: 'o', kind: 'point', x: 0, y: 20 },
      { id: 'circ', kind: 'circle', center: 'o', radius: 5 },
      { id: 'arc', kind: 'arc', center: 'o', start: 'a', end: 'b' },
      { id: 'spl', kind: 'spline', controlPoints: ['a', 'b', 'c'] },
    ]);
  });

  it('maps every one of the eighteen constraint kinds, with the same ids and the evaluated values', () => {
    const sketch = toSolverSketch(everyKind());
    expect(sketch.constraints).toHaveLength(18);
    expect(sketch.constraints.every((c) => c.enabled === true)).toBe(true);
    const kinds = sketch.constraints.map((c) => c.constraint.kind);
    expect(new Set(kinds).size).toBe(18);
    expect(sketch.constraints[0]).toEqual({ id: 'k1', enabled: true, constraint: { kind: 'coincident', a: A, b: B } });
    expect(sketch.constraints[9]).toEqual({ id: 'k10', enabled: true, constraint: { kind: 'symmetric', a: A, b: B, about: 'l1' } });
    expect(sketch.constraints[15]).toEqual({ id: 'k16', enabled: true, constraint: { kind: 'angle', a: 'l1', b: 'l2', value: Math.PI / 2 } });
    expect(sketch.constraints[17]).toEqual({ id: 'k18', enabled: true, constraint: { kind: 'diameter', entity: 'circ', value: 10 } });
  });

  it('a tangent constraint keeps its internal flag when it has one, and sends none when it has none', () => {
    const inside = toSolverSketch({ entities: [], constraints: [{ id: 't', constraint: { kind: 'tangent', a: 'c1', b: 'c2', internal: true } as SolverConstraintKind }] });
    expect(inside.constraints[0]!.constraint).toEqual({ kind: 'tangent', a: 'c1', b: 'c2', internal: true });
    const outside = toSolverSketch({ entities: [], constraints: [{ id: 't', constraint: { kind: 'tangent', a: 'c1', b: 'c2' } }] });
    expect(outside.constraints[0]!.constraint).toEqual({ kind: 'tangent', a: 'c1', b: 'c2' });
    expect('internal' in outside.constraints[0]!.constraint).toBe(false);
  });

  it('a symmetric constraint about a point keeps the point selection', () => {
    const about = { entity: 'c', point: 'self' } as const;
    const sketch = toSolverSketch({ entities: [], constraints: [{ id: 's', constraint: { kind: 'symmetric', a: A, b: B, about } }] });
    expect(sketch.constraints[0]!.constraint).toEqual({ kind: 'symmetric', a: A, b: B, about: { entity: 'c', point: 'self' } });
  });

  it('a point reference that names a line end keeps its role', () => {
    const sketch = toSolverSketch({ entities: [], constraints: [{ id: 'f', constraint: { kind: 'fixed', point: { entity: 'l1', point: 'end' } } }] });
    expect(sketch.constraints[0]!.constraint).toEqual({ kind: 'fixed', point: { entity: 'l1', point: 'end' } });
  });

  it('an entity kind the solver cannot express is refused by name, not dropped', () => {
    // P8-07 maps ellipses; a text is still a kind the solver does not know, so it is the one refused here.
    const request = { entities: [{ id: 'e', kind: 'text' } as unknown as SolverEntity], constraints: [] };
    let caught: unknown = null;
    try {
      toSolverSketch(request);
    } catch (err) {
      caught = err;
    }
    expect(isSketchUnsupported(caught)).toBe(true);
    expect((caught as { reason: string }).reason).toContain('text');
  });

  it('a constraint kind the solver cannot express is refused by name, not dropped', () => {
    const constraint = { id: 'x', constraint: { kind: 'tangentArc', a: 'l1', b: 'l2' } as unknown as SolverConstraintKind } as SolverConstraint;
    let caught: unknown = null;
    try {
      toSolverSketch({ entities: [], constraints: [constraint] });
    } catch (err) {
      caught = err;
    }
    expect(isSketchUnsupported(caught)).toBe(true);
    expect((caught as { reason: string }).reason).toContain('tangentArc');
  });
});

/** A solver answer with the given fields. Unset fields are empty or converged-and-consistent defaults. */
function answer(partial: Partial<SolverResult>): SolverResult {
  return {
    status: 'under',
    solved: true,
    ellipses: {},
    dof: 2,
    consistent: true,
    redundant: [],
    partlyRedundant: [],
    conflicting: [],
    suspects: [],
    inactive: [],
    points: {},
    radii: {},
    mobility: [],
    residualMax: 0,
    diagnostics: [],
    timings: { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs: 0 },
    ...partial,
  };
}

/** The arc a1 used by the arc tests: centre p0, end points ps and pe. */
const withArc: SolveRequest = {
  entities: [
    { id: 'p0', kind: 'point', x: 0, y: 0 },
    { id: 'ps', kind: 'point', x: 5, y: 0 },
    { id: 'pe', kind: 'point', x: 0, y: 5 },
    { id: 'a1', kind: 'arc', center: 'p0', start: 'ps', end: 'pe' },
  ],
  constraints: [],
};

const twoPoints: SolveRequest = {
  entities: [
    { id: 'a', kind: 'point', x: 0, y: 0 },
    { id: 'b', kind: 'point', x: 10, y: 0 },
    { id: 'circ', kind: 'circle', center: 'a', radius: 5 },
  ],
  constraints: [
    { id: 'k1', constraint: { kind: 'distance', a: A, b: B, value: 10 } },
    { id: 'k2', constraint: { kind: 'horizontal', line: 'l' } },
  ],
};

describe('fromSolverResult: the solver answer becomes the contract result', () => {
  it('a converged sketch with degrees of freedom is solved, with its points, radii and mobility', () => {
    const r = fromSolverResult(
      answer({
        status: 'under',
        dof: 1,
        points: { a: { x: 0, y: 0 }, b: { x: 10, y: 0.5 } },
        radii: { circ: 5 },
        mobility: [
          { entityId: 'a', movable: false, freeDof: 0 },
          { entityId: 'b', movable: true, freeDof: 1 },
          { entityId: 'circ', movable: true, freeDof: 1 },
        ],
      }),
      twoPoints,
    );
    expect(r.status).toBe('solved');
    expect(r.dof).toBe(1);
    expect(r.points).toEqual({ a: { x: 0, y: 0 }, b: { x: 10, y: 0.5 } });
    expect(r.radii).toEqual({ circ: 5 });
    expect(r.mobility).toEqual({ a: 0, b: 1, circ: 1 });
    expect(r.suspects).toBeUndefined();
  });

  it('a fully determined sketch is solved with zero degrees of freedom', () => {
    expect(fromSolverResult(answer({ status: 'fully', dof: 0 }), twoPoints)).toMatchObject({ status: 'solved', dof: 0 });
  });

  it('an entirely redundant constraint gives status redundant, with its id, and the sketch still solves', () => {
    const r = fromSolverResult(
      answer({
        status: 'fully',
        dof: 0,
        redundant: ['k2'],
        diagnostics: [{ severity: 'warning', code: 'redundant', message: "Constraint 'k2' is redundant.", constraintIds: ['k2'], entityIds: [] }],
      }),
      twoPoints,
    );
    expect(r.status).toBe('redundant');
    expect(r.redundant).toEqual(['k2']);
    expect(r.diagnostics).toEqual([{ code: 'REDUNDANT', message: "Constraint 'k2' is redundant.", constraints: ['k2'] }]);
  });

  it('a partly redundant constraint is reported as redundancy, but not as a fully redundant id', () => {
    const r = fromSolverResult(answer({ status: 'fully', dof: 0, partlyRedundant: ['k1'] }), twoPoints);
    expect(r.status).toBe('redundant');
    expect(r.redundant).toEqual([]);
    expect(r.diagnostics).toEqual([expect.objectContaining({ code: 'REDUNDANT', constraints: ['k1'] })]);
  });

  it('a proved conflict is conflicting, names the conflicting ids, and has no degrees of freedom', () => {
    const r = fromSolverResult(
      answer({
        status: 'over',
        solved: false,
        dof: null,
        consistent: false,
        conflicting: ['k1', 'k2'],
        diagnostics: [{ severity: 'error', code: 'conflict', message: 'Constraints k1 and k2 cannot all hold.', constraintIds: ['k1', 'k2'], entityIds: [] }],
      }),
      twoPoints,
    );
    expect(r).toMatchObject({ status: 'conflicting', dof: -1, conflicting: ['k1', 'k2'] });
    expect(r.suspects).toBeUndefined();
    expect(r.diagnostics).toEqual([{ code: 'CONFLICT', message: 'Constraints k1 and k2 cannot all hold.', constraints: ['k1', 'k2'] }]);
  });

  it('a failed solve is failed, never conflicting, and keeps its suspects as suspects', () => {
    const r = fromSolverResult(
      answer({
        status: 'failed',
        solved: false,
        dof: null,
        consistent: true,
        suspects: [{ id: 'k2', reason: 'edited in this request' }],
        diagnostics: [{ severity: 'error', code: 'not-converged', message: 'The solver did not converge.', constraintIds: ['k2'], entityIds: [] }],
      }),
      twoPoints,
    );
    expect(r.status).toBe('failed');
    expect(r.dof).toBe(-1);
    expect(r.conflicting).toEqual([]);
    expect(r.suspects).toEqual([{ id: 'k2', reason: 'edited in this request' }]);
    expect(r.diagnostics).toEqual([{ code: 'NOT_CONVERGED', message: 'The solver did not converge.', constraints: ['k2'] }]);
  });

  it('input errors map to INVALID_INPUT, and informational findings are not part of the contract', () => {
    const r = fromSolverResult(
      answer({
        status: 'failed',
        solved: false,
        dof: null,
        diagnostics: [
          { severity: 'error', code: 'invalid-reference', message: 'k1 refers to e9, which is not in the sketch.', constraintIds: ['k1'], entityIds: [] },
          { severity: 'info', code: 'under-constrained', message: 'Two degrees of freedom.', constraintIds: [], entityIds: [] },
          { severity: 'info', code: 'superseded', message: 'A newer edit replaced this solve.', constraintIds: [], entityIds: [] },
        ],
      }),
      twoPoints,
    );
    expect(r.diagnostics).toEqual([{ code: 'INVALID_INPUT', cause: 'reference', message: 'k1 refers to e9, which is not in the sketch.', constraints: ['k1'] }]);
  });

  it('every diagnostic code the solver uses for a non-converged or invalid sketch maps to a contract code', () => {
    const codes: Record<string, string> = {
      'not-converged': 'NOT_CONVERGED',
      'verification-failed': 'NOT_CONVERGED',
      'degenerate-geometry': 'NOT_CONVERGED',
      'solver-error': 'NOT_CONVERGED',
      'invalid-combination': 'INVALID_INPUT',
      'invalid-value': 'INVALID_INPUT',
      'arc-mismatch': 'INVALID_INPUT',
      // A stop at the solver's own time limit has its own contract code, so it is never read as a true failure to converge.
      'time-limit': 'TIME_LIMIT',
    };
    for (const [code, expected] of Object.entries(codes)) {
      const r = fromSolverResult(
        answer({ status: 'failed', solved: false, diagnostics: [{ severity: 'error', code: code as never, message: code, constraintIds: [], entityIds: [] }] }),
        twoPoints,
      );
      expect(r.diagnostics[0]?.code, code).toBe(expected);
    }
  });

  it('an input error says why it is invalid, and which entities it is about', () => {
    const r = fromSolverResult(
      answer({
        status: 'failed',
        solved: false,
        dof: null,
        diagnostics: [
          { severity: 'error', code: 'arc-mismatch', message: "Arc 'a1' has end points at very different distances from its centre.", constraintIds: [], entityIds: ['a1'] },
        ],
      }),
      withArc,
    );
    expect(r.diagnostics).toEqual([
      { code: 'INVALID_INPUT', cause: 'arc-endpoints', message: "Arc 'a1' has end points at very different distances from its centre.", constraints: [], entities: ['a1'] },
    ]);
  });

  it('an arc-mismatch warning (a small mismatch, accepted) is not reported as an input error', () => {
    const r = fromSolverResult(
      answer({
        status: 'under',
        solved: true,
        dof: 0,
        diagnostics: [{ severity: 'warning', code: 'arc-mismatch', message: 'Arc a1 is slightly off.', constraintIds: [], entityIds: ['a1'] }],
      }),
      withArc,
    );
    expect(r.diagnostics).toEqual([]);
  });

  it('each input error code gives its cause: a missing reference, an impossible combination, a bad value', () => {
    const causes: [string, string][] = [
      ['invalid-reference', 'reference'],
      ['invalid-combination', 'combination'],
      ['invalid-value', 'value'],
    ];
    for (const [code, cause] of causes) {
      const r = fromSolverResult(
        answer({ status: 'failed', solved: false, dof: null, diagnostics: [{ severity: 'error', code: code as never, message: code, constraintIds: [], entityIds: [] }] }),
        twoPoints,
      );
      expect(r.diagnostics[0]).toMatchObject({ code: 'INVALID_INPUT', cause });
    }
  });

  it('a result that names an id the request did not contain is an error, not a result', () => {
    expect(() => fromSolverResult(answer({ status: 'over', conflicting: ['ghost'] }), twoPoints)).toThrow(/constraint 'ghost'/);
    expect(() => fromSolverResult(answer({ points: { ghost: { x: 1, y: 1 } } }), twoPoints)).toThrow(/point 'ghost'/);
    expect(() => fromSolverResult(answer({ mobility: [{ entityId: 'ghost', movable: false, freeDof: 0 }] }), twoPoints)).toThrow(/entity 'ghost'/);
    expect(() => fromSolverResult(answer({ status: 'failed', suspects: [{ id: 'ghost', reason: 'x' }] }), twoPoints)).toThrow(/constraint 'ghost'/);
  });

  it('round trip: the ids sent come back unchanged for every kind of entity and constraint', () => {
    const request = everyKind();
    const sketch = toSolverSketch(request);
    const back = fromSolverResult(
      answer({
        status: 'failed',
        solved: false,
        suspects: request.constraints.map((c) => ({ id: c.id, reason: 'round trip' })),
        points: { a: { x: 0, y: 0 } },
        mobility: sketch.entities.map((e) => ({ entityId: e.id, movable: true, freeDof: 1 })),
      }),
      request,
    );
    expect(back.suspects?.map((s) => s.id)).toEqual(request.constraints.map((c) => c.id));
    expect(Object.keys(back.mobility).sort()).toEqual(request.entities.map((e) => e.id).sort());
  });
});

describe('P3-03 kinds: point to line, two lines, a point on a curve, and the origin as a reference', () => {
  const origin = { entity: '#origin', point: 'self' } as const;
  const p = { entity: 'hc', point: 'self' } as const;

  it('a point to line size is the solver distance to the line, with its value', () => {
    const sketch = toSolverSketch({ entities: [], constraints: [{ id: 'd1', constraint: { kind: 'distanceToLine', a: p, line: 'e4', value: 10 } }] });
    expect(sketch.constraints[0]!.constraint).toEqual({ kind: 'distance', a: p, line: 'e4', value: 10 });
  });

  it('a distance between two lines is the solver distance between the lines', () => {
    const sketch = toSolverSketch({ entities: [], constraints: [{ id: 'd2', constraint: { kind: 'distanceBetweenLines', a: 'l1', b: 'l2', value: 40 } }] });
    expect(sketch.constraints[0]!.constraint).toEqual({ kind: 'distance', a: 'l1', b: 'l2', value: 40 });
  });

  it('a point on a curve is the solver coincidence with a curve', () => {
    const sketch = toSolverSketch({ entities: [], constraints: [{ id: 'on', constraint: { kind: 'pointOnCurve', point: p, curve: 'c1' } }] });
    expect(sketch.constraints[0]!.constraint).toEqual({ kind: 'coincident', a: p, curve: 'c1' });
  });

  it('the origin selection passes through unchanged, and the origin is not sent as an entity', () => {
    const sketch = toSolverSketch({ entities: [], constraints: [{ id: 'h', constraint: { kind: 'horizontalDistance', a: origin, b: p, value: 20 } }] });
    expect(sketch.constraints[0]!.constraint).toEqual({ kind: 'horizontalDistance', a: origin, b: p, value: 20 });
    expect(sketch.entities).toEqual([]);
  });
});
