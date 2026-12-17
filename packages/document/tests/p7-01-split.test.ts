// P7-01 split, on the real kernel (occt-wasm in Node). The block is 60 x 60 x 10 (x -30..30, y -30..30, z 0..10), volume 36000.
// Hand values: a plane at z = 5 gives two halves of 60 x 60 x 5 = 18000. A plane through the origin at 45 degrees about the X axis
// cuts the block into 21000 and 15000 (the cut is z = y over y in -30..30 and z in 0..10). Faces that stay keep their names
// (blk/...); the new cut faces are named by the split (sp/cap:...).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { Feature, ModelDocument, PlaneRef, SplitFeature } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, pointSketch, TOP } from './support/mechanical-docs';
import { edgeRef } from '../src/testing/fixtures';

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

const MID: PlaneRef = { kind: 'referencePlane', featureId: 'mid' };
const XY: PlaneRef = { kind: 'origin', plane: 'XY' };

function midPlane(distance: string): Feature {
  return { id: 'mid', name: 'Mid plane', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: XY, distance: { expr: distance } } };
}

function angledPlane(angle: string): Feature {
  return { id: 'ang', name: 'Angled plane', kind: 'referencePlane', suppressed: false, spec: { method: 'angle', base: XY, axis: { kind: 'originAxis', axis: 'X' }, angle: { expr: angle } } };
}

function split(over: Partial<SplitFeature> = {}): SplitFeature {
  return { id: 'sp', name: 'Split 1', kind: 'split', suppressed: false, target: 'blk', plane: MID, keep: 'both', flip: false, ...over };
}

function withFeatures(extra: Feature[]): ModelDocument {
  const base = centredBlock(60, 60);
  return { ...base, features: [...base.features, ...extra] };
}

async function regen(doc: ModelDocument, generation = 1): Promise<RegenRun> {
  return newRegen().regenerate(doc, { generation });
}

function vol(run: RegenRun, bodyId: string): number {
  const b = run.current.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the current run`);
  return volumeOf(kernel, b.token);
}

describe('P7-01 split: halves and sides on the real kernel', () => {
  it('a plane at z = 5 halves the block: the side the normal points away from keeps the id, and both halves are 18000 mm3', async () => {
    const run = await regen(withFeatures([midPlane('5 mm'), split()]));
    expect(run.current.features.get('sp')).toEqual({ state: 'ok' });
    expect(vol(run, 'blk')).toBeCloseTo(18000, 0);
    expect(vol(run, 'sp')).toBeCloseTo(18000, 0);
    expect(run.current.bodies.get('blk')!.bounds.max[2]).toBeCloseTo(5, 6);
    expect(run.current.bodies.get('sp')!.bounds.min[2]).toBeCloseTo(5, 6);
  });

  it('the cut faces are named by the split, and the faces that stay keep their block names', async () => {
    const run = await regen(withFeatures([midPlane('5 mm'), split()]));
    const keys = (id: string) => run.current.bodies.get(id)!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(keys('blk')).toContain('sp/cap:top');
    expect(keys('blk')).toContain('blk/cap:bottom');
    expect(keys('sp')).toContain('sp/cap:bottom');
    expect(keys('sp')).toContain('blk/cap:top');
  });

  it('flip gives the id to the other side: the upper half keeps the block id', async () => {
    const run = await regen(withFeatures([midPlane('5 mm'), split({ flip: true })]));
    expect(vol(run, 'blk')).toBeCloseTo(18000, 0);
    expect(run.current.bodies.get('blk')!.bounds.min[2]).toBeCloseTo(5, 6);
    expect(run.current.bodies.get('sp')!.bounds.max[2]).toBeCloseTo(5, 6);
  });

  it('keep one keeps only the side that keeps the id: the lower half, and no new body', async () => {
    const run = await regen(withFeatures([midPlane('5 mm'), split({ keep: 'one' })]));
    expect(run.current.features.get('sp')).toEqual({ state: 'ok' });
    expect(run.current.bodies.has('sp')).toBe(false);
    expect(vol(run, 'blk')).toBeCloseTo(18000, 0);
    expect(run.current.bodies.get('blk')!.bounds.max[2]).toBeCloseTo(5, 6);
  });

  it('keep one with flip keeps only the upper half, under the block id', async () => {
    const run = await regen(withFeatures([midPlane('5 mm'), split({ keep: 'one', flip: true })]));
    expect(run.current.bodies.has('sp')).toBe(false);
    expect(run.current.bodies.get('blk')!.bounds.min[2]).toBeCloseTo(5, 6);
  });

  it('a plane at 45 degrees through the origin cuts the block into 21000 and 15000 mm3', async () => {
    const run = await regen(withFeatures([angledPlane('45 deg'), split({ plane: { kind: 'referencePlane', featureId: 'ang' } })]));
    expect(run.current.features.get('sp')).toEqual({ state: 'ok' });
    const volumes = [vol(run, 'blk'), vol(run, 'sp')].sort((a, b) => a - b);
    expect(volumes[0]).toBeCloseTo(15000, 0);
    expect(volumes[1]).toBeCloseTo(21000, 0);
  });
});

describe('P7-01 split: refusals in words', () => {
  it('a plane that misses the body is refused, and the body stays in the last valid model', async () => {
    const run = await regen(withFeatures([midPlane('20 mm'), split()]));
    expect(run.current.features.get('sp')).toMatchObject({ state: 'error', code: 'SPLIT_MISSES' });
    const state = run.current.features.get('sp') as { message: string };
    expect(state.message).toContain('does not cut Block');
    expect(state.message).toContain('Nothing changed.');
  });

  it('a body that was deleted before the split is refused, and names the delete', async () => {
    const del = { id: 'del', name: 'Delete part 1', kind: 'deleteBody' as const, suppressed: false, bodies: ['blk'] };
    const run = await regen(withFeatures([midPlane('5 mm'), del, split()]));
    expect(run.current.features.get('sp')).toMatchObject({ state: 'error', code: 'BODY_DELETED' });
    const state = run.current.features.get('sp') as { message: string };
    expect(state.message).toContain('"Delete part 1" deleted it');
  });

  it('a plane that is gone is refused in words', async () => {
    const run = await regen(withFeatures([split({ plane: { kind: 'referencePlane', featureId: 'nope' } })]));
    expect(run.current.features.get('sp')).toMatchObject({ state: 'error', code: 'PLANE_LOST' });
  });

  it('a body that a later step needs is blocked by the split, and says which step it waits for', async () => {
    const after: Feature = { id: 'x', name: 'Fillet 9', kind: 'fillet', suppressed: false, target: 'sp', edges: [], radius: { expr: '1 mm' } };
    const run = await regen(withFeatures([midPlane('20 mm'), split(), after]));
    expect(run.current.features.get('x')).toEqual({ state: 'blocked', because: ['f:sp'] });
  });
});

describe('P7-01 split: the faces and features on the far side survive a moved plane', () => {
  // A 6 mm hole, 4 mm deep, from the top, and a 0.5 mm fillet on the top edge at y = -30: both in the upper part, which the
  // plane never reaches when it moves from z = 5 to z = 3. Hole: pi * 3^2 * 4 = 113.097 mm3. Fillet: (1 - pi / 4) * 0.5^2 * 60 = 3.218 mm3.
  const topEdge = edgeRef('blk', 'blk/cap:top', 'blk/lat:l0', [0, -30, 10], 60);
  const feats = (distance: string): Feature[] => [
    { id: 'fil', name: 'Fillet 1', kind: 'fillet', suppressed: false, target: 'blk', edges: [topEdge], radius: { expr: '0.5 mm' } },
    { id: 'rp', name: 'Top plane', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: XY, distance: { expr: '10 mm' } } },
    pointSketch('hs', TOP, [{ id: 'h1', x: '20 mm', y: '0 mm' }]),
    { id: 'hole', name: 'Hole 1', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'hs', points: ['h1'], diameter: { expr: '6 mm' }, depth: { kind: 'blind', depth: { expr: '4 mm' } } },
    midPlane(distance),
    split(),
  ];

  it('moving the plane from z = 5 to z = 3 keeps the fillet and the hole, and the upper part keeps both', async () => {
    const low = await regen(withFeatures(feats('3 mm')), 2);
    expect(low.current.features.get('fil')).toEqual({ state: 'ok' });
    expect(low.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(low.current.features.get('sp')).toEqual({ state: 'ok' });
    expect(low.current.bodies.get('sp')!.bounds.min[2]).toBeCloseTo(3, 6);
    // The upper part is z 3..10 (7 mm), less the hole and the fillet.
    expect(vol(low, 'sp')).toBeCloseTo(60 * 60 * 7 - 113.097 - 3.218, 0);
  });
});
