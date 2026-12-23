// Holes and a pattern of holes placed from a sketch on the side face of a block (ADR-012 face planes), on the real kernel.
// The block is the sample part: 40 x 20 x 10 mm, its side face x = 40 has outward normal +X. Local (10, 5) on that
// face is world (40, 10, 5). A hole goes into the material, and when the width changes the face and the holes move.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { sketchOnFace, type FaceSketchOffer } from '../src/regen/face-plane';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import type { HoleFeature, ModelDocument, PatternFeature, PlaneRef } from '../src/schema/types';
import { pointSketch } from './support/mechanical-docs';
import { RealKernel, volumeOf } from './support/real-kernel';

const PI = Math.PI;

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

function volumeIn(run: RegenResult): number {
  return volumeOf(kernel, run.bodies.get('f2')!.token);
}

/** The side face x = 40 of the block, as a face plane, from a run of the bare block. */
async function sidePlane(): Promise<PlaneRef> {
  const base = await newRegen().regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 0 });
  const body = base.current.bodies.get('f2')!;
  const item = body.tracked.items.find((i) => i.kind === 'face' && i.key === 'f2/lat:e2');
  if (!item) throw new Error('side face f2/lat:e2 not tracked');
  const offer = sketchOnFace({ bodyId: 'f2', tracked: body.tracked }, item.index) as FaceSketchOffer;
  if (!offer.ok) throw new Error(`no offer on the side face: ${offer.reason}`);
  return offer.plane;
}

function sideHoleDoc(plane: PlaneRef, hole: Partial<HoleFeature>, pattern?: PatternFeature): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  const holeFeature: HoleFeature = {
    id: 'hole',
    name: 'Side hole',
    kind: 'hole',
    suppressed: false,
    target: 'f2',
    sketchId: 'ss',
    points: ['sp'],
    diameter: { expr: '4 mm' },
    depth: { kind: 'blind', depth: { expr: '5 mm' } },
    ...hole,
  };
  const sketch = pointSketch('ss', plane, [{ id: 'sp', x: '10 mm', y: '5 mm' }]);
  return { ...base, features: [...base.features, sketch, holeFeature, ...(pattern ? [pattern] : [])] };
}

/** The wall of the hole named `point` in the body, found by its stable name. */
function wallCentroidX(run: RegenResult, point: string): number[] {
  const walls = run.bodies
    .get('f2')!
    .tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder' && i.key.includes(`lat:${point}`));
  return walls.map((w) => w.fingerprint.centroid[0]!).sort((a, b) => a - b);
}

describe('holes from a sketch on the side face x = 40', () => {
  it('a blind hole goes into the material: removed = pi * 2^2 * 5 = 20 pi, and its wall is centred 2.5 mm in from the face', async () => {
    const plane = await sidePlane();
    const run = await newRegen().regenerate(sideHoleDoc(plane, {}), { generation: 1 });
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(run.current.status).toBe('ok');
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 20 * PI, 3);
    // Six block faces, the wall and the flat floor.
    expect(run.current.bodies.get('f2')!.tracked.items.filter((i) => i.kind === 'face').length).toBe(8);
    // The wall runs from x = 40 to x = 35, so its centroid is at x = 37.5.
    const xs = wallCentroidX(run.current, 'sp');
    expect(xs).toHaveLength(1);
    expect(xs[0]).toBeCloseTo(37.5, 3);
  });

  it('a flipped side hole points out of the block, misses it, and is refused in words', async () => {
    const plane = await sidePlane();
    const run = await newRegen().regenerate(sideHoleDoc(plane, { flip: true }), { generation: 1 });
    expect(run.current.features.get('hole')).toMatchObject({ state: 'error', code: 'HOLE_MISSES_BODY' });
  });

  it('a hole and its own sketch can both be suppressed: the block stays, without the hole', async () => {
    const doc = sideHoleDoc(await sidePlane(), {});
    const off = (ids: readonly string[]) => ({ ...doc, features: doc.features.map((f) => (ids.includes(f.id) ? { ...f, suppressed: true } : f)) });
    const regen = newRegen();
    for (const [i, ids] of [['ss', 'hole'], ['hole'], [], ['ss', 'hole']].entries()) {
      const run = await regen.regenerate(off(ids), { generation: i + 1 });
      expect(volumeIn(run.current)).toBeCloseTo(ids.length > 0 ? 8000 : 8000 - 20 * PI, 3);
    }
  });

  it('a hole on the side follows the face when the width goes from 40 to 60 mm: the hole moves to x = 60', async () => {
    const plane = await sidePlane();
    const regen = newRegen();
    const doc = sideHoleDoc(plane, {});
    const first = await regen.regenerate(doc, { generation: 1 });
    expect(volumeIn(first.current)).toBeCloseTo(8000 - 20 * PI, 3);

    const wider = await regen.regenerate(setParamExpr(doc, 'width', '60 mm'), { generation: 2 });
    expect(wider.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(wider.current.bodies.get('f2')!.bounds.max[0]).toBeCloseTo(60, 6);
    expect(volumeIn(wider.current)).toBeCloseTo(12000 - 20 * PI, 3);
    expect(wallCentroidX(wider.current, 'sp')[0]).toBeCloseTo(57.5, 3);
  });
});

describe('a pattern of holes on the side face', () => {
  it('a linear pattern of 2 side holes along Y at 6 mm spacing: removed = 2 * 20 pi, and it follows the face to width 60', async () => {
    const plane = await sidePlane();
    const pattern: PatternFeature = {
      id: 'pat',
      name: 'Side row',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: ['hole'],
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'Y' }, count: { expr: '2' }, spacing: { expr: '6 mm' } },
      target: 'f2',
    };
    const regen = newRegen();
    const doc = sideHoleDoc(plane, {}, pattern);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 40 * PI, 3);
    // Both walls sit on the side face's plane of holes: x = 37.5, at y = 10 and y = 16.
    const walls = run.current.bodies
      .get('f2')!
      .tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder');
    expect(walls).toHaveLength(2);
    for (const w of walls) expect(w.fingerprint.centroid[0]).toBeCloseTo(37.5, 3);
    const ys = walls.map((w) => w.fingerprint.centroid[1]!).sort((a, b) => a - b);
    expect(ys[0]).toBeCloseTo(10, 3);
    expect(ys[1]).toBeCloseTo(16, 3);

    const wider = await regen.regenerate(setParamExpr(doc, 'width', '60 mm'), { generation: 2 });
    expect(wider.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(wider.current)).toBeCloseTo(12000 - 40 * PI, 3);
    const wallsWider = wider.current.bodies
      .get('f2')!
      .tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder');
    for (const w of wallsWider) expect(w.fingerprint.centroid[0]).toBeCloseTo(57.5, 3);
  });
});
