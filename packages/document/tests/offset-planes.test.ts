// Offset reference planes on the real kernel. A plane 20 mm above Top carries a 10 x 10 square; the square extrudes 5 mm
// as a new body. Volumes and bounds are hand calculations: 10 x 10 x 5 = 500 mm3 between z 20 and 25.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import { addOffsetPlane, deleteFeature, directDependents, offsetPlaneFeature, setOffsetPlane } from '../src';
import type { Feature, ModelDocument, PlaneRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { rectangleFrom } from './support/mechanical-docs';

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };
const ABOVE: PlaneRef = { kind: 'referencePlane', featureId: 'lift' };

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

/** A part with the plane, a 10 x 10 square on it, and a 5 mm extrude of that square as a new body. */
function partOnPlane(distance: string): ModelDocument {
  const plane = offsetPlaneFeature('lift', 'Lift', XY, distance);
  const sketch = rectangleFrom('sq', ABOVE, '2 mm', '3 mm', '10 mm', '10 mm');
  return { ...emptyPart(), features: [plane, sketch, extrudeNew('ext', 'sq', '5 mm')] };
}

function bodyOf(run: RegenResult) {
  const b = run.bodies.get('ext');
  if (!b) throw new Error('no body ext');
  return b;
}

describe('offset reference planes', () => {
  it('a plane 20 mm above Top: its frame lies at z = 20, and a 10 x 10 x 5 extrude sits between z 20 and 25', async () => {
    const run = await newRegen().regenerate(partOnPlane('20 mm'), { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(run.current.planes.get('lift')!.origin[2]).toBeCloseTo(20, 9);
    const body = bodyOf(run.current);
    expect(volumeOf(kernel, body.token)).toBeCloseTo(500, 3);
    expect(body.bounds.min[2]).toBeCloseTo(20, 6);
    expect(body.bounds.max[2]).toBeCloseTo(25, 6);
  });

  it('changing the distance to 30 mm moves the body with the plane', async () => {
    const doc = setOffsetPlane(partOnPlane('20 mm'), 'lift', XY, '30 mm');
    const run = await newRegen().regenerate(doc, { generation: 1 });
    const body = bodyOf(run.current);
    expect(body.bounds.min[2]).toBeCloseTo(30, 6);
    expect(body.bounds.max[2]).toBeCloseTo(35, 6);
    expect(volumeOf(kernel, body.token)).toBeCloseTo(500, 3);
  });

  it('the distance takes a parameter name and a formula, and a parameter change moves the plane', async () => {
    const withParam = { ...partOnPlane('gap * 2'), parameters: [...emptyPart().parameters, { id: 'p-gap', name: 'gap', kind: 'length' as const, expr: '10 mm', scope: { kind: 'document' as const } }] };
    const run = await newRegen().regenerate(withParam, { generation: 1 });
    expect(run.current.planes.get('lift')!.origin[2]).toBeCloseTo(20, 9);
    const moved = await newRegen().regenerate(setParamExpr(withParam, 'gap', '15 mm'), { generation: 2 });
    expect(moved.current.planes.get('lift')!.origin[2]).toBeCloseTo(30, 9);
  });

  it('a flipped plane is the same plane with a negated distance: it lies 20 mm below Top', async () => {
    const run = await newRegen().regenerate(partOnPlane('-(20 mm)'), { generation: 1 });
    expect(run.current.planes.get('lift')!.origin[2]).toBeCloseTo(-20, 9);
  });

  it('a plane in use cannot be deleted without its dependants: the document is left as it was', () => {
    const doc = partOnPlane('20 mm');
    expect(directDependents(doc, 'lift')).toEqual(expect.arrayContaining(['sq']));
    const result = deleteFeature(doc, 'lift');
    expect(result.removed).toEqual([]);
    expect(result.document).toBe(doc);
  });

  it('adds at the end of the tree, and refuses a plane whose base comes after it', () => {
    const base = { ...emptyPart(), features: [] as Feature[] };
    const added = addOffsetPlane(base, offsetPlaneFeature('lift', 'Lift', XY, '20 mm'));
    expect(added.features.map((f) => f.id)).toEqual(['lift']);
    expect(() => addOffsetPlane(base, offsetPlaneFeature('p2', 'Above', ABOVE, '5 mm'))).toThrow();
  });
});
