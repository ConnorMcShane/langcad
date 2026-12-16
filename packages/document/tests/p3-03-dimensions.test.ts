// P3-03 at the document level: a point-to-line size and a distance between parallel lines are sent to the solver with
// their expressions evaluated, a changed value moves the solved hole and recuts the solid, and the sketch origin is
// a reference that is never reported as an entity. The solver here is the FakeSolver; the real one is tested in packages/solver.

import { describe, expect, it } from 'vitest';
import { addFeature, addParameter } from '../src/edit/commands';
import { Regenerator, type RegenResult } from '../src/regen';
import { toSolverKind } from '../src/regen/features';
import { emptyDocument } from '../src/samples/block-part';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { setParamExpr } from '../src/testing/fixtures';
import { SKETCH_ORIGIN_ID, type Feature, type ModelDocument, type SketchConstraint, type SketchConstraintKind, type SketchEntity } from '../src/schema/types';
import { LENGTH } from '../src/expr/units';

const GLOBAL = { kind: 'global' } as const;
const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });
const ORIGIN = P(SKETCH_ORIGIN_ID);

/** A 100 x 60 rectangle (corners ep1..ep4, sides e1 bottom, e2 right, e3 top, e4 left), fully fixed. */
function rectangle(): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  const entities: SketchEntity[] = [
    { id: 'ep1', kind: 'point', x: 0, y: 0 },
    { id: 'ep2', kind: 'point', x: 100, y: 0 },
    { id: 'ep3', kind: 'point', x: 100, y: 60 },
    { id: 'ep4', kind: 'point', x: 0, y: 60 },
    { id: 'e1', kind: 'line', start: 'ep1', end: 'ep2' },
    { id: 'e2', kind: 'line', start: 'ep2', end: 'ep3' },
    { id: 'e3', kind: 'line', start: 'ep3', end: 'ep4' },
    { id: 'e4', kind: 'line', start: 'ep4', end: 'ep1' },
  ];
  const constraints: SketchConstraint[] = [
    { id: 'k_fix', enabled: true, constraint: { kind: 'fixed', point: P('ep1') } },
    { id: 'k_h1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'k_v2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'k_h3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'k_v4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
    { id: 'k_w', enabled: true, constraint: { kind: 'horizontalDistance', a: P('ep1'), b: P('ep2'), value: { expr: '100 mm' } } },
    { id: 'k_h', enabled: true, constraint: { kind: 'verticalDistance', a: P('ep2'), b: P('ep3'), value: { expr: '60 mm' } } },
  ];
  return { entities, constraints };
}

function sketch(id: string, entities: SketchEntity[], constraints: SketchConstraint[]): Feature {
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities, constraints };
}

/** A plate with a hole whose centre is `hole_x` from the left edge and `hole_y` from the bottom edge, cut by extrude f1. */
function plate(holeX: string, holeY: string): ModelDocument {
  const r = rectangle();
  let d = emptyDocument('doc-p3-03-plate', 'P3-03 plate');
  d = addParameter(d, { id: 'p_hx', name: 'hole_x', kind: 'length', expr: holeX, scope: GLOBAL });
  d = addParameter(d, { id: 'p_hy', name: 'hole_y', kind: 'length', expr: holeY, scope: GLOBAL });
  const entities: SketchEntity[] = [...r.entities, { id: 'hc', kind: 'point', x: 12, y: 20 }, { id: 'hole', kind: 'circle', center: 'hc', radius: 5 }];
  const constraints: SketchConstraint[] = [
    ...r.constraints,
    { id: 'k_d', enabled: true, constraint: { kind: 'diameter', entity: 'hole', value: { expr: '10 mm' } } },
    { id: 'k_left', enabled: true, constraint: { kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr: 'hole_x' } } },
    { id: 'k_bottom', enabled: true, constraint: { kind: 'distanceToLine', a: P('hc'), line: 'e1', value: { expr: 'hole_y' } } },
  ];
  d = addFeature(d, sketch('s1', entities, constraints));
  d = addFeature(d, {
    id: 'f1',
    name: 'Extrude 1',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [['hole']] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '5 mm' } },
    operation: 'newBody',
  });
  return d;
}

/** The fake solver is a least-squares solver: its answers agree with the exact values to about 1e-9, not exactly. */
function expectAt(p: { x: number; y: number }, x: number, y: number): void {
  expect(Math.abs(p.x - x)).toBeLessThan(1e-6);
  expect(Math.abs(p.y - y)).toBeLessThan(1e-6);
}

function fresh() {
  const kernel = new FakeKernel();
  const solver = new FakeSolver();
  const regen = new Regenerator({ kernel, solver });
  return { kernel, solver, regen };
}

async function regenerate(regen: Regenerator, kernel: FakeKernel, doc: ModelDocument, gen: number) {
  const before = kernel.calls.length;
  const run = await regen.regenerate(doc, { generation: gen });
  return { current: run.current, ops: kernel.calls.slice(before) };
}

/** The centre of the hole loop of a sketch's first region with a hole, as the regions report it. */
function holeCentre(r: RegenResult, sketchId: string): { x: number; y: number } | undefined {
  for (const reg of r.sketches.get(sketchId)?.regions ?? []) {
    for (const loop of reg.holes) {
      for (const piece of loop.pieces) if (piece.curve.kind === 'circle') return { x: piece.curve.center[0], y: piece.curve.center[1] };
    }
  }
  return undefined;
}

describe('a point-to-line size places a hole and a changed value moves it', () => {
  it('a hole 10 mm from the left edge and 15 mm from the bottom edge', async () => {
    const { kernel, regen } = fresh();
    const { current } = await regenerate(regen, kernel, plate('10 mm', '15 mm'), 1);
    expect(current.status).toBe('ok');
    expect(current.sketches.get('s1')!.status).toBe('solved');
    expect(current.sketches.get('s1')!.dof).toBe(0);
    expectAt(current.sketches.get('s1')!.points.hc!, 10, 15);
    expectAt(holeCentre(current, 's1')!, 10, 15);
  });

  it('changing hole_x from 10 to 20 moves the hole, keeps y at 15, and recuts the solid', async () => {
    const { kernel, regen } = fresh();
    const doc = plate('10 mm', '15 mm');
    await regenerate(regen, kernel, doc, 1);
    const { current, ops } = await regenerate(regen, kernel, setParamExpr(doc, 'hole_x', '20 mm'), 2);
    expect(current.status).toBe('ok');
    expectAt(current.sketches.get('s1')!.points.hc!, 20, 15);
    expectAt(holeCentre(current, 's1')!, 20, 15);
    // The sketch and the extrude are rebuilt, so the solid is recut at the new place.
    expect(ops).toContain('extrude');
  });

  it('a size that reads a parameter name is evaluated like a typed one', () => {
    const env = new Map([['hole_x', { kind: 'num' as const, value: 10, dim: LENGTH }]]);
    const k = toSolverKind({ kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr: 'hole_x' } }, env);
    expect(k).toEqual({ kind: 'distanceToLine', a: P('hc'), line: 'e4', value: 10 });
  });

  it('zero and negative values follow the rule for every distance: refused as not greater than zero', () => {
    const env = new Map([['hole_x', { kind: 'num' as const, value: -4, dim: LENGTH }]]);
    expect(() => toSolverKind({ kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr: '0 mm' } }, new Map())).toThrow(
      'the distance from the line is 0 mm. A size must be greater than zero.',
    );
    expect(() => toSolverKind({ kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr: 'hole_x' } }, env)).toThrow(
      'the distance from the line "hole_x" is -4 mm. A size must be greater than zero.',
    );
  });
});

describe('a distance between two parallel lines', () => {
  // Bottom edge A-B fixed at y = 0; top edge C-D starts at (0, 38), (100, 44), with C under A and D under B.
  // The distance 40 from the bottom edge to the start of the top edge makes the top edge parallel and 40 above.
  it('places the top edge 40 mm above the bottom edge', async () => {
    const { kernel, regen } = fresh();
    const entities: SketchEntity[] = [
      { id: 'A', kind: 'point', x: 0, y: 0 },
      { id: 'B', kind: 'point', x: 100, y: 0 },
      { id: 'C', kind: 'point', x: 0, y: 38 },
      { id: 'D', kind: 'point', x: 100, y: 44 },
      { id: 'bottom', kind: 'line', start: 'A', end: 'B' },
      { id: 'top', kind: 'line', start: 'C', end: 'D' },
      // Vertical side lines pin C under A and D under B: their x is 0 and 100.
      { id: 'lft', kind: 'line', start: 'A', end: 'C' },
      { id: 'rgt', kind: 'line', start: 'B', end: 'D' },
    ];
    const constraints: SketchConstraint[] = [
      { id: 'k1', enabled: true, constraint: { kind: 'fixed', point: P('A') } },
      { id: 'k2', enabled: true, constraint: { kind: 'horizontal', line: 'bottom' } },
      { id: 'k3', enabled: true, constraint: { kind: 'horizontalDistance', a: P('A'), b: P('B'), value: { expr: '100 mm' } } },
      { id: 'k4', enabled: true, constraint: { kind: 'vertical', line: 'lft' } },
      { id: 'k5', enabled: true, constraint: { kind: 'vertical', line: 'rgt' } },
      { id: 'k6', enabled: true, constraint: { kind: 'distanceBetweenLines', a: 'bottom', b: 'top', value: { expr: '40 mm' } } },
    ];
    let d = emptyDocument('doc-p3-03-strip', 'strip');
    d = addFeature(d, sketch('s2', entities, constraints));
    const { current } = await regenerate(regen, kernel, d, 1);
    expect(current.status).toBe('ok');
    expectAt(current.sketches.get('s2')!.points.C!, 0, 40);
    expectAt(current.sketches.get('s2')!.points.D!, 100, 40);
    expect(current.sketches.get('s2')!.dof).toBe(0);
  });
});

describe('the sketch origin as a reference', () => {
  // The circle centre is at 20 mm along x and 15 mm along y from the origin, so it is at (20, 15). The origin is not
  // an entity, so it is never reported among the sketch's points.
  it('a point placed from the origin along both axes, reported without the origin', async () => {
    const { kernel, regen } = fresh();
    const entities: SketchEntity[] = [
      { id: 'hc', kind: 'point', x: 3, y: 4 },
      { id: 'ring', kind: 'circle', center: 'hc', radius: 3 },
    ];
    const constraints: SketchConstraint[] = [
      { id: 'o1', enabled: true, constraint: { kind: 'horizontalDistance', a: ORIGIN, b: P('hc'), value: { expr: '20 mm' } } },
      { id: 'o2', enabled: true, constraint: { kind: 'verticalDistance', a: ORIGIN, b: P('hc'), value: { expr: '15 mm' } } },
      { id: 'o3', enabled: true, constraint: { kind: 'diameter', entity: 'ring', value: { expr: '6 mm' } } },
    ];
    let d = emptyDocument('doc-p3-03-origin', 'origin');
    d = addFeature(d, sketch('s3', entities, constraints));
    const { current } = await regenerate(regen, kernel, d, 1);
    expect(current.status).toBe('ok');
    const out = current.sketches.get('s3')!;
    expectAt(out.points.hc!, 20, 15);
    expect(Object.keys(out.points)).toEqual(['hc']);
    expect(out.dof).toBe(0);
  });

  it('the origin is sent as a reference, not as an entity, and its selectors pass through unchanged', () => {
    const k = toSolverKind({ kind: 'horizontalDistance', a: ORIGIN, b: P('hc'), value: { expr: '20 mm' } } as unknown as SketchConstraintKind, new Map());
    expect(k).toEqual({ kind: 'horizontalDistance', a: ORIGIN, b: P('hc'), value: 20 });
  });
});
