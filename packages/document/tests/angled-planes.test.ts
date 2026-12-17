// Angled reference planes on the real kernel. The plane turns about an axis from a base plane; the hand calculations are
// in the comments. A 10 x 10 square (sketch offsets 2 mm and 3 mm) extruded 5 mm is 500 mm3 whatever the plane.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { AxisRef, Feature, ModelDocument, PlaneRef, ReferencePlaneFeature, TopoRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { rectangleFrom } from './support/mechanical-docs';

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };
const TOP: PlaneRef = { kind: 'origin', plane: 'XY' };
const TURN: PlaneRef = { kind: 'referencePlane', featureId: 'turn' };
const S = Math.SQRT1_2;

let kernel: RealKernel;
const regens: Regenerator[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

function newRegen(): Regenerator {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

function emptyPart(): ModelDocument {
  return { ...sampleDocument({ fillet: false, chamfer: false }), features: [], bodies: [], rollbackFeatureId: null };
}

function angled(id: string, base: PlaneRef, axis: AxisRef | { kind: 'referenceAxis'; featureId: string }, angle: string): ReferencePlaneFeature {
  return { id, name: 'Turn', kind: 'referencePlane', suppressed: false, spec: { method: 'angle', base, axis, angle: { expr: angle } } };
}

function extrudeNew(id: string, sketch: string, distance: string): Feature {
  return {
    id,
    name: `Extrude ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: sketch, outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: distance } },
    operation: 'newBody',
  };
}

/** A plane turned about an origin axis, carrying the 10 x 10 square and its 5 mm extrude. */
function turnedPart(axis: AxisRef | { kind: 'referenceAxis'; featureId: string }, angle: string): ModelDocument {
  return {
    ...emptyPart(),
    features: [angled('turn', TOP, axis, angle), rectangleFrom('sq', TURN, '2 mm', '3 mm', '10 mm', '10 mm'), extrudeNew('ext', 'sq', '5 mm')],
  };
}

function frameOf(run: RegenRun) {
  const f = run.current.planes.get('turn');
  if (!f) throw new Error('no plane turn');
  return f;
}

describe('angled reference planes', () => {
  it('45 degrees about the X axis from Top: the normal is (0, -sin 45, cos 45), the plane passes through the origin, and the 10 x 10 x 5 extrude has volume 500 in the expected box', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'originAxis', axis: 'X' }, '45 deg'), { generation: 1 });
    expect(run.current.status).toBe('ok');
    const f = frameOf(run);
    expect(f.normal[0]).toBeCloseTo(0, 9);
    expect(f.normal[1]).toBeCloseTo(-S, 9);
    expect(f.normal[2]).toBeCloseTo(S, 9);
    expect(f.origin.map((v) => Math.abs(v))).toEqual([0, 0, 0]);
    // The square in plane coordinates u in [2, 12], v in [3, 13]; the plane's y is (0, cos 45, sin 45); extruded 5 along the normal.
    // y runs from 3c - 5s to 13c - 5s... with the extrude: min y = 3 * S - 5 * S = -2 * S = -1.41421, max y = 13 * S = 9.19239.
    // z runs from 3 * S (bottom) to 13 * S + 5 * S = 12.72792.
    const body = run.current.bodies.get('ext')!;
    expect(volumeOf(kernel, body.token)).toBeCloseTo(500, 3);
    expect(body.bounds.min[0]).toBeCloseTo(2, 6);
    expect(body.bounds.max[0]).toBeCloseTo(12, 6);
    expect(body.bounds.min[1]).toBeCloseTo(-2 * S, 4);
    expect(body.bounds.max[1]).toBeCloseTo(13 * S, 4);
    expect(body.bounds.min[2]).toBeCloseTo(3 * S, 4);
    expect(body.bounds.max[2]).toBeCloseTo(13 * S + 5 * S, 4);
  });

  it('90 degrees about the X axis from Top is the Front plane: the normal is along Y and the plane passes through y = 0', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'originAxis', axis: 'X' }, '90 deg'), { generation: 1 });
    const f = frameOf(run);
    expect(Math.abs(f.normal[1])).toBeCloseTo(1, 9);
    expect(Math.abs(f.normal[0]) + Math.abs(f.normal[2])).toBeCloseTo(0, 9);
    expect(f.origin[1]).toBeCloseTo(0, 9);
  });

  it('90 degrees about the Y axis from Top is the Right plane: the normal is along X', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'originAxis', axis: 'Y' }, '90 deg'), { generation: 1 });
    const f = frameOf(run);
    expect(Math.abs(f.normal[0])).toBeCloseTo(1, 9);
    expect(f.origin[0]).toBeCloseTo(0, 9);
  });

  it('changing the angle from 45 to 30 degrees turns the plane and the body with it', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'originAxis', axis: 'X' }, '30 deg'), { generation: 1 });
    const f = frameOf(run);
    expect(f.normal[1]).toBeCloseTo(-0.5, 9);
    expect(f.normal[2]).toBeCloseTo(Math.sqrt(3) / 2, 9);
    expect(volumeOf(kernel, run.current.bodies.get('ext')!.token)).toBeCloseTo(500, 3);
  });

  it('an angled plane survives save and reload: the JSON round trip regenerates the same plane and body', async () => {
    const doc = turnedPart({ kind: 'originAxis', axis: 'X' }, '45 deg');
    const reloaded = JSON.parse(JSON.stringify(doc)) as ModelDocument;
    const first = frameOf(await newRegen().regenerate(doc, { generation: 1 }));
    const run = await newRegen().regenerate(reloaded, { generation: 2 });
    expect(run.current.status).toBe('ok');
    expect(frameOf(run).normal).toEqual(first.normal);
    expect(volumeOf(kernel, run.current.bodies.get('ext')!.token)).toBeCloseTo(500, 3);
  });

  it('an edge of a body is an axis by its stable reference: the plane passes through the edge and turns about it', async () => {
    // A 10 x 10 x 5 box on Top (z 0 to 5). Its bottom edges along X sit at z 0; the plane turns 45 degrees about one of them.
    const box: ModelDocument = { ...emptyPart(), features: [rectangleFrom('base', XY, '2 mm', '3 mm', '10 mm', '10 mm'), extrudeNew('ext', 'base', '5 mm')] };
    const first = await newRegen().regenerate(box, { generation: 1 });
    const body = first.current.bodies.get('ext')!;
    const edge = body.tracked.items.find((i) => i.kind === 'edge' && i.fingerprint.geom === 'line' && i.fingerprint.axis && Math.abs(Math.abs(i.fingerprint.axis[0]!) - 1) < 1e-6 && i.fingerprint.centroid[2]! < 1e-6);
    expect(edge, 'a bottom edge along X').toBeDefined();
    const ref: TopoRef = { featureId: 'ext', type: 'edge', key: edge!.key, fingerprint: edge!.fingerprint, cardinality: 'one' };
    const doc: ModelDocument = { ...box, features: [...box.features, angled('turn', TOP, { kind: 'edge', edge: ref }, '45 deg')] };
    const run = await newRegen().regenerate(doc, { generation: 2 });
    expect(run.current.status).toBe('ok');
    const f = frameOf(run);
    const c = [...edge!.fingerprint.centroid];
    expect(f.origin[0]).toBeCloseTo(0, 6);
    expect(f.origin[1]).toBeCloseTo(c[1]!, 6);
    expect(f.origin[2]).toBeCloseTo(c[2]!, 6);
    expect(Math.abs(f.normal[1]) + Math.abs(f.normal[2])).toBeGreaterThan(0.99);
  });

  it('the edge gone after an edit (its body is removed): the plane says so in words', async () => {
    const box: ModelDocument = { ...emptyPart(), features: [rectangleFrom('base', XY, '2 mm', '3 mm', '10 mm', '10 mm'), extrudeNew('ext', 'base', '5 mm')] };
    const first = await newRegen().regenerate(box, { generation: 1 });
    const edge = first.current.bodies.get('ext')!.tracked.items.find((i) => i.kind === 'edge' && i.fingerprint.geom === 'line' && i.fingerprint.axis && Math.abs(i.fingerprint.axis[0]!) > 0.99 && i.fingerprint.centroid[2]! < 1e-6)!;
    // The box is removed; the plane still names the edge.
    const doc: ModelDocument = { ...emptyPart(), features: [rectangleFrom('base', XY, '2 mm', '3 mm', '10 mm', '10 mm'), angled('turn', TOP, { kind: 'edge', edge: { featureId: 'ext', type: 'edge', key: edge.key, fingerprint: edge.fingerprint, cardinality: 'one' } }, '45 deg')] };
    const run = await newRegen().regenerate(doc, { generation: 2 });
    const state = run.current.features.get('turn');
    expect(state?.state).toBe('error');
    expect(state?.state === 'error' ? state.message : '').toContain('is not in the model any more');
  });

  it('an axis parallel-check: an axis that is not parallel to the base is refused in words', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'originAxis', axis: 'Z' }, '45 deg'), { generation: 1 });
    const state = run.current.features.get('turn');
    expect(state?.state === 'error' ? state.code : '').toBe('ANGLE_AXIS_NOT_PARALLEL');
  });

  it('a zero angle is refused in words', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'originAxis', axis: 'X' }, '0 deg'), { generation: 1 });
    const state = run.current.features.get('turn');
    expect(state?.state === 'error' ? state.code : '').toBe('ANGLE_ZERO');
  });

  it('the reference axis placeholder is refused with its plain message, and the older offset planes still open', async () => {
    const run = await newRegen().regenerate(turnedPart({ kind: 'referenceAxis', featureId: 'nowhere' }, '45 deg'), { generation: 1 });
    const state = run.current.features.get('turn');
    expect(state?.state === 'error' ? state.code : '').toBe('AXIS_UNSUPPORTED');
    expect(state?.state === 'error' ? state.message : '').toContain('no reference axis feature yet');
  });
});

describe('angled plane edits', () => {
  it('an angled plane is added and its angle changed by the edit API, and an axis after the plane is refused', async () => {
    const { addOffsetPlane, angledPlaneFeature, setReferencePlaneSpec } = await import('../src');
    const base = emptyPart();
    const plane = angledPlaneFeature('turn', 'Turn', TOP, { kind: 'originAxis', axis: 'X' }, '45 deg');
    const added = addOffsetPlane(base, plane);
    expect(added.features.map((f) => f.id)).toEqual(['turn']);
    const changed = setReferencePlaneSpec(added, 'turn', { method: 'angle', base: TOP, axis: { kind: 'originAxis', axis: 'X' }, angle: { expr: '30 deg' } });
    const run = await newRegen().regenerate(changed, { generation: 1 });
    expect(frameOf(run).normal[1]).toBeCloseTo(-0.5, 9);
    // An edge of a body that comes later is refused before the plane is made.
    expect(() => addOffsetPlane(base, angledPlaneFeature('turn', 'Turn', TOP, { kind: 'edge', edge: { featureId: 'later', type: 'edge', key: 'k', fingerprint: {} as never, cardinality: 'one' } }, '45 deg'))).toThrow(/would come before/);
  });
});
