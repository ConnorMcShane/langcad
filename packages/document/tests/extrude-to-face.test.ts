// Extrude up to a face, on the real kernel (P4-05). The block is 60 x 60 x 10 (x -30..30, y -30..30, z 0..10), so its top face
// is z = 10. The square is 10 x 10 at (2, 3) on Top, so it is 10 x 10 x 10 = 1000 mm3 from z 0 to z 10.
//   block 36000; a new body up to the top face 1000; with a 2 mm extra 1200; a cut up to the top face 36000 - 1000 = 35000;
//   with the block 15 mm tall, the same cut is 60 x 60 x 15 - 10 x 10 x 15 = 54000 - 1500 = 52500.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { addFeature } from '../src/edit/commands';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { ExtrudeExtent, Feature, ModelDocument, PlaneRef, TopoRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { circleSketch, rectangleFrom } from './support/mechanical-docs';

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };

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

function block(distance: string): Feature[] {
  return [
    rectangleFrom('bsq', XY, '-30 mm', '-30 mm', '60 mm', '60 mm'),
    { id: 'blk', name: 'Block', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'bsq', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: distance } }, operation: 'newBody' },
  ];
}

function square(): Feature {
  return rectangleFrom('sq', XY, '2 mm', '3 mm', '10 mm', '10 mm');
}

function upTo(id: string, face: TopoRef, opts: { operation: 'newBody' | 'cut'; offset?: string; flip?: boolean }): Feature {
  const extent: ExtrudeExtent = { kind: 'toFace', face, ...(opts.offset ? { offset: { expr: opts.offset } } : {}) };
  return {
    id,
    name: `Up ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 'sq', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
    direction: { kind: 'oneSide', flip: opts.flip ?? false },
    extent,
    operation: opts.operation,
    ...(opts.operation === 'cut' ? { target: 'blk' } : {}),
  } as Feature;
}

/** The reference of the flat face at height z with normal +z (or -z when down), as the app's topology pick makes it. */
/** The first face of a body whose fingerprint matches, as a reference the app's topology pick would make. */
function faceWhere(run: RegenRun, featureId: string, match: (fp: TopoRef['fingerprint']) => boolean): TopoRef {
  const body = run.current.bodies.get(featureId);
  if (!body) throw new Error(`no body ${featureId}`);
  const item = body.tracked.items.find((i) => i.kind === 'face' && match(i.fingerprint));
  if (!item) throw new Error(`no matching face on ${featureId}`);
  return { featureId, type: 'face', key: item.key, fingerprint: item.fingerprint, cardinality: 'one' };
}

function faceAt(run: RegenRun, featureId: string, z: number, up = true): TopoRef {
  const body = run.current.bodies.get(featureId);
  if (!body) throw new Error(`no body ${featureId}`);
  const item = body.tracked.items.find(
    (i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && i.fingerprint.axis && Math.abs(i.fingerprint.axis[2]! - (up ? 1 : -1)) < 1e-6 && Math.abs(i.fingerprint.centroid[2]! - z) < 1e-6,
  );
  if (!item) throw new Error(`no face at ${z}`);
  return { featureId, type: 'face', key: item.key, fingerprint: item.fingerprint, cardinality: 'one' };
}

describe('extrude up to a face', () => {
  it('a new body 10 x 10 up to the top face of the block (z 10): 1000 mm3; with 2 mm extra: 1200 mm3', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const top = faceAt(first, 'blk', 10);
    const doc = (offset?: string): ModelDocument => ({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', top, { operation: 'newBody', offset })] });
    const run = await regen.regenerate(doc(), { generation: 2 });
    expect(run.current.status).toBe('ok');
    expect(volumeOf(kernel, run.current.bodies.get('ext')!.token)).toBeCloseTo(1000, 3);
    const extra = await regen.regenerate(doc('2 mm'), { generation: 3 });
    expect(extra.current.status).toBe('ok');
    expect(volumeOf(kernel, extra.current.bodies.get('ext')!.token)).toBeCloseTo(1200, 3);
  });

  it('a cut up to the top face takes 1000 mm3 from the block: 36000 - 1000 = 35000', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const run = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('cut', faceAt(first, 'blk', 10), { operation: 'cut' })] }, { generation: 2 });
    expect(run.current.status).toBe('ok');
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(35000, 3);
  });

  it('the cut follows the face when the block grows: the same reference, a 15 mm block, 60 x 60 x 15 - 10 x 10 x 15 = 52500 mm3', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const top = faceAt(first, 'blk', 10);
    const taller = await regen.regenerate({ ...emptyPart(), features: [...block('15 mm'), square(), upTo('cut', top, { operation: 'cut' })] }, { generation: 2 });
    expect(taller.current.status).toBe('ok');
    expect(volumeOf(kernel, taller.current.bodies.get('blk')!.token)).toBeCloseTo(52500, 3);
  });

  it('a face at or behind the sketch is refused in words: the bottom face (z 0) and the top face flipped', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const bottom = faceAt(first, 'blk', 0, false);
    const behind = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', bottom, { operation: 'newBody' })] }, { generation: 2 });
    expect(behind.current.status).toBe('failed');
    const s = behind.current.features.get('ext')!;
    expect(s.state === 'error' ? s.code : '').toBe('FACE_BEHIND');
    const flipped = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', faceAt(first, 'blk', 10), { operation: 'newBody', flip: true })] }, { generation: 3 });
    const f = flipped.current.features.get('ext')!;
    expect(f.state === 'error' ? f.code : '').toBe('FACE_BEHIND');
  });

  it('a face that is gone is refused in words', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const gone: TopoRef = { ...faceAt(first, 'blk', 10), key: 'blk/no-such-face', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 99], axis: [0, 0, 1] } };
    const run = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', gone, { operation: 'newBody' })] }, { generation: 2 });
    const s = run.current.features.get('ext')!;
    expect(s.state === 'error' ? s.code : '').toBe('FACE_LOST');
    expect(s.state === 'error' ? s.message : '').toMatch(/not in the model any more/);
  });

  it('a negative extra distance stops short of the face: 10 x 10 x (10 - 4) = 600 mm3, and it is stored as given', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const doc = { ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', faceAt(first, 'blk', 10), { operation: 'newBody', offset: '-4 mm' })] };
    const run = await regen.regenerate(doc, { generation: 2 });
    expect(run.current.status).toBe('ok');
    expect(volumeOf(kernel, run.current.bodies.get('ext')!.token)).toBeCloseTo(600, 3);
    const stored = doc.features.find((f) => f.id === 'ext')!;
    expect(stored.kind === 'extrude' && stored.extent.kind === 'toFace' ? stored.extent.offset : undefined).toEqual({ expr: '-4 mm' });
  });

  it('a negative extra distance that takes the length to zero or below is refused in words (FACE_BEHIND)', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const top = faceAt(first, 'blk', 10);
    for (const [gen, offset] of [[2, '-10 mm'], [3, '-12 mm']] as const) {
      const run = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', top, { operation: 'newBody', offset })] }, { generation: gen });
      const s = run.current.features.get('ext')!;
      expect(s.state === 'error' ? s.code : '').toBe('FACE_BEHIND');
    }
  });

  it('a flat side face that is not parallel to the sketch is refused (FACE_NOT_PARALLEL): the block side at x 30', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const side = faceWhere(first, 'blk', (fp) => fp.geom === 'plane' && Math.abs(fp.axis![0]!) > 0.999);
    const run = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square(), upTo('ext', side, { operation: 'newBody' })] }, { generation: 2 });
    const s = run.current.features.get('ext')!;
    expect(s.state === 'error' ? s.code : '').toBe('FACE_NOT_PARALLEL');
    expect(s.state === 'error' ? s.message : '').toMatch(/not parallel to the sketch/);
  });

  it('a curved face is refused in words (FACE_NOT_FLAT): the side of a 5 mm radius cylinder', async () => {
    const regen = newRegen();
    const cylinder: Feature[] = [
      circleSketch('cs', XY, 0, 0, 5),
      { id: 'cyl', name: 'Cylinder', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'cs', outer: ['csr'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: '10 mm' } }, operation: 'newBody' } as Feature,
    ];
    const first = await regen.regenerate({ ...emptyPart(), features: [...cylinder, square()] }, { generation: 1 });
    expect(first.current.status).toBe('ok');
    const curved = faceWhere(first, 'cyl', (fp) => fp.geom === 'cylinder');
    const run = await regen.regenerate({ ...emptyPart(), features: [...cylinder, square(), upTo('ext', curved, { operation: 'newBody' })] }, { generation: 2 });
    const s = run.current.features.get('ext')!;
    expect(s.state === 'error' ? s.code : '').toBe('FACE_NOT_FLAT');
    expect(s.state === 'error' ? s.message : '').toMatch(/not flat/);
  });

  it('a face made by a feature after the extrude is refused when the extrude is added (BEFORE_DEPENDENCY), as for every reference', async () => {
    const regen = newRegen();
    const first = await regen.regenerate({ ...emptyPart(), features: [...block('10 mm'), square()] }, { generation: 1 });
    const top = faceAt(first, 'blk', 10);
    // After the square and before the block that makes the face: refused, as for any reference.
    const between: ModelDocument = { ...emptyPart(), features: [square(), ...block('10 mm')] };
    expect(() => addFeature(between, upTo('ext', top, { operation: 'newBody' }), 1)).toThrow(/would come before blk/);
    // After the block: accepted.
    expect(() => addFeature({ ...emptyPart(), features: [...block('10 mm'), square()] }, upTo('ext', top, { operation: 'newBody' }), 3)).not.toThrow();
  });
});
