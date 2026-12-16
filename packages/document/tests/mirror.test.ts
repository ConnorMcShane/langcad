// Mirror of features and of bodies, on the real kernel. Each check is a hand calculation: volumes, bounds, the centre of
// mass of an asymmetric body (a mirror reflects it; a 180 degree turn would not), and the outward normals of the faces
// the mirror makes. The base is a centred 40 x 20 x 10 mm block (origin at the middle of the bottom face), or the sample
// block (0..40 in x) where a flat side face is the mirror plane.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { sketchOnFace, type FaceSketchOffer } from '../src/regen/face-plane';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import type { Feature, FilletFeature, HoleFeature, ModelDocument, PatternFeature, PlaneRef, TopoRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, circleSketch, param, pointSketch, topPlane, TOP } from './support/mechanical-docs';

const PI = Math.PI;
const XY: PlaneRef = { kind: 'origin', plane: 'XY' };
const YZ: PlaneRef = { kind: 'origin', plane: 'YZ' };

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

function bodyIn(run: RegenResult, bodyId: string) {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the run`);
  return b;
}

function volumeIn(run: RegenResult, bodyId: string): number {
  return volumeOf(kernel, bodyIn(run, bodyId).token);
}

function centreOfMass(run: RegenResult, bodyId: string): [number, number, number] {
  const c = kernel.session.properties(bodyIn(run, bodyId).token).centerOfMass;
  return [c[0]!, c[1]!, c[2]!];
}

/** Planar faces of a body whose centroid lies at `value` on axis `idx` (0 = x, 1 = y, 2 = z). */
function planarFacesAt(run: RegenResult, bodyId: string, idx: 0 | 1 | 2, value: number) {
  return bodyIn(run, bodyId).tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && Math.abs(i.fingerprint.centroid[idx] - value) < 1e-6);
}

/** An axis is a unit vector; compared element by element, so -0 and +0 are the same direction. */
function expectAxis(actual: readonly number[] | undefined, expected: readonly number[]): void {
  expect(actual).toBeDefined();
  for (let i = 0; i < 3; i++) expect(actual![i]).toBeCloseTo(expected[i]!, 9);
}

/** Cylindrical walls' centroid x values, sorted. */
function wallsX(run: RegenResult, bodyId: string): number[] {
  return bodyIn(run, bodyId)
    .tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder')
    .map((w) => w.fingerprint.centroid[0]!)
    .sort((a, b) => a - b);
}

function mirrorOf(id: string, seeds: readonly string[], plane: PlaneRef, join: boolean | undefined, target: string): PatternFeature {
  return {
    id,
    name: `Mirror ${id}`,
    kind: 'pattern',
    suppressed: false,
    seedFeatureIds: [...seeds],
    spec: join === undefined ? { type: 'mirror', plane } : { type: 'mirror', plane, join },
    target,
  };
}

/** A 2 mm radius boss on the top plane at (10, 5), joined to body blk, `distance` high. */
function bossFeature(id: string, distance: string): Feature {
  return {
    id,
    name: `Boss ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: `s${id}`, outer: [`s${id}r`], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: distance } },
    operation: 'join',
    target: 'blk',
  };
}

function bossSketch(id: string): Feature {
  return circleSketch(`s${id}`, TOP, 10, 5, 2);
}

/** The centred block with its top plane, plus a boss at (10, 5) on top. */
function blockWithBoss(distance = '3 mm', extraParams: readonly ModelDocument['parameters'][number][] = []): ModelDocument {
  const base = centredBlock(40, 20);
  return {
    ...base,
    parameters: [...extraParams],
    features: [...base.features, topPlane(), bossSketch('boss'), bossFeature('boss', distance)],
  };
}

/** The sample block's side face x = 40, as a face plane, from a run of the bare block. */
async function sideFacePlane(): Promise<PlaneRef> {
  const base = await newRegen().regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 0 });
  const body = base.current.bodies.get('f2')!;
  const item = body.tracked.items.find((i) => i.kind === 'face' && i.key === 'f2/lat:e2');
  if (!item) throw new Error('side face f2/lat:e2 not tracked');
  const offer = sketchOnFace({ bodyId: 'f2', tracked: body.tracked }, item.index) as FaceSketchOffer;
  if (!offer.ok) throw new Error(`no offer on the side face: ${offer.reason}`);
  return offer.plane;
}

// The boss's volume (a 2 mm radius cylinder) for a height h: pi * 2^2 * h.
const bossVolume = (h: number) => PI * 4 * h;

describe('mirror of a feature: a boss mirrored about the YZ origin plane', () => {
  it('a joined mirror adds a copy at x = -10: volume 8000 + 2 pi r^2 h, two walls at x = -10 and x = 10, outward top caps', async () => {
    const doc: ModelDocument = { ...blockWithBoss(), features: [...blockWithBoss().features, mirrorOf('mir', ['boss'], YZ, true, 'blk')] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    expect(run.current.status).toBe('ok');
    expect(volumeIn(run.current, 'blk')).toBeCloseTo(8000 + 2 * bossVolume(3), 3);
    expect(wallsX(run.current, 'blk')[0]).toBeCloseTo(-10, 3);
    expect(wallsX(run.current, 'blk')[1]).toBeCloseTo(10, 3);
    // Both boss tops sit at z = 13 and point up (+Z); the mirror does not turn them over.
    const tops = planarFacesAt(run.current, 'blk', 2, 13);
    expect(tops).toHaveLength(2);
    for (const t of tops) expectAxis(t.fingerprint.axis, [0, 0, 1]);
  });

  it('a mirror not joined makes a new body: the boss copy alone, volume 2 pi r^2 h, at x = -10', async () => {
    const doc: ModelDocument = { ...blockWithBoss(), features: [...blockWithBoss().features, mirrorOf('mir', ['boss'], YZ, false, 'blk')] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current, 'blk')).toBeCloseTo(8000 + bossVolume(3), 3);
    expect(volumeIn(run.current, 'mir')).toBeCloseTo(bossVolume(3), 3);
    const copyWalls = wallsX(run.current, 'mir');
    expect(copyWalls).toHaveLength(1);
    expect(copyWalls[0]).toBeCloseTo(-10, 3);
  });
});

describe('mirror of a body: an asymmetric body is reflected, not turned', () => {
  it('a body mirror not joined: the copy has the reflected centre of mass (-cx, cy), not the turned one (-cx, -cy), and the same volume', async () => {
    const doc: ModelDocument = { ...blockWithBoss(), features: [...blockWithBoss().features, mirrorOf('mir', [], YZ, false, 'blk')] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    const [cx, cy, cz] = centreOfMass(run.current, 'blk');
    // The boss is at +x and +y of the block, so the centre of mass is off-centre in both.
    expect(cx).toBeGreaterThan(0.01);
    expect(cy).toBeGreaterThan(0.01);
    const [mx, my, mz] = centreOfMass(run.current, 'mir');
    expect(mx).toBeCloseTo(-cx, 6);
    expect(my).toBeCloseTo(cy, 6);
    expect(mz).toBeCloseTo(cz, 6);
    expect(volumeIn(run.current, 'mir')).toBeCloseTo(volumeIn(run.current, 'blk'), 6);
    // The mirror's bottom face (x = -20) points out, to -X; its top face is at x = 20 with +X, as the original.
    expectAxis(planarFacesAt(run.current, 'mir', 0, -20)[0]!.fingerprint.axis, [-1, 0, 0]);
    expectAxis(planarFacesAt(run.current, 'mir', 0, 20)[0]!.fingerprint.axis, [1, 0, 0]);
  });

  it('a body mirror joined about the top reference plane doubles the height: volume 16000, bounds z 0..20, outward top at z = 20', async () => {
    const base = centredBlock(40, 20);
    const doc: ModelDocument = { ...base, features: [...base.features, topPlane(), mirrorOf('mir', [], TOP, true, 'blk')] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current, 'blk')).toBeCloseTo(16000, 3);
    const b = bodyIn(run.current, 'blk').bounds;
    expect(b.min[2]).toBeCloseTo(0, 6);
    expect(b.max[2]).toBeCloseTo(20, 6);
    expectAxis(planarFacesAt(run.current, 'blk', 2, 20)[0]!.fingerprint.axis, [0, 0, 1]);
  });

  it('a body mirror joined about a flat side face of the sample block: volume 16000, bounds x 0..80', async () => {
    const side = await sideFacePlane();
    const base = sampleDocument({ fillet: false, chamfer: false });
    const doc: ModelDocument = { ...base, features: [...base.features, mirrorOf('mir', [], side, true, 'f2')] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current, 'f2')).toBeCloseTo(16000, 3);
    expect(bodyIn(run.current, 'f2').bounds.max[0]).toBeCloseTo(80, 6);
    expectAxis(planarFacesAt(run.current, 'f2', 0, 80)[0]!.fingerprint.axis, [1, 0, 0]);
  });
});

describe('mirror of a hole and refusals', () => {
  it('a hole at x = 10 mirrored about YZ gives a hole at x = -10: volume 8000 - 2 * 40 pi', async () => {
    const base = centredBlock(40, 20);
    const hole: HoleFeature = { id: 'hole', name: 'Hole', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'sh', points: ['h1'], diameter: { expr: '4 mm' }, depth: { kind: 'through' } };
    const doc: ModelDocument = {
      ...base,
      features: [...base.features, pointSketch('sh', XY, [{ id: 'h1', x: '10 mm', y: '0 mm' }]), hole, mirrorOf('mir', ['hole'], YZ, true, 'blk')],
    };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current, 'blk')).toBeCloseTo(8000 - 80 * PI, 3);
    expect(wallsX(run.current, 'blk')[0]).toBeCloseTo(-10, 3);
    expect(wallsX(run.current, 'blk')[1]).toBeCloseTo(10, 3);
  });

  it('a hole cannot be mirrored into a new body: the refusal says to mirror it joined, in words', async () => {
    const base = centredBlock(40, 20);
    const hole: HoleFeature = { id: 'hole', name: 'Hole', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'sh', points: ['h1'], diameter: { expr: '4 mm' }, depth: { kind: 'through' } };
    const doc: ModelDocument = {
      ...base,
      features: [...base.features, pointSketch('sh', XY, [{ id: 'h1', x: '10 mm', y: '0 mm' }]), hole, mirrorOf('mir', ['hole'], YZ, false, 'blk')],
    };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    const state = run.current.features.get('mir');
    expect(state).toMatchObject({ state: 'error', code: 'MIRROR_HOLE_NEW_BODY' });
    expect(state && state.state === 'error' ? state.message : '').toContain('mirror it joined');
  });

  it('a mirror plane the body does not reach is refused: the image does not touch the body, and the last good body stays', async () => {
    const regen = newRegen();
    const good = await regen.regenerate(blockWithBoss(), { generation: 1 });
    expect(good.current.status).toBe('ok');
    const far: PlaneRef = { kind: 'referencePlane', featureId: 'rp2' };
    const rp2: Feature = { id: 'rp2', name: 'Far plane', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '60 mm' } } };
    const base = blockWithBoss();
    const bad = await regen.regenerate({ ...base, features: [...base.features, rp2, mirrorOf('mir', [], far, true, 'blk')] }, { generation: 2 });
    const state = bad.current.features.get('mir');
    expect(state).toMatchObject({ state: 'error', code: 'PATTERN_INSTANCE_MISSES' });
    expect(state && state.state === 'error' ? state.message : '').toContain('the mirror image does not touch the body');
    expect(bad.current.status).toBe('failed');
    expect(volumeOf(kernel, bad.viewport!.bodies.get('blk')!.token)).toBeCloseTo(8000 + bossVolume(3), 3);
  });
});

describe('a fillet on the mirrored boss survives a size change', () => {
  it('fillet the rim of the mirror image, then change the boss height from 3 to 4 mm: the edge is still found and the volume follows', async () => {
    const regen = newRegen();
    const base = blockWithBoss('bh', [param('p_bh', 'bh', '3 mm')]);
    const doc: ModelDocument = { ...base, features: [...base.features, mirrorOf('mir', ['boss'], YZ, true, 'blk')] };
    const first = await regen.regenerate(doc, { generation: 1 });
    expect(first.current.status).toBe('ok');
    // The mirror image's top rim: its key carries the mirror tag #m, and its centroid is at z = 13.
    const rim = bodyIn(first.current, 'blk').tracked.items.find((i) => i.kind === 'edge' && i.key.includes('#m') && i.fingerprint.geom === 'circle' && i.fingerprint.centroid[2] > 12.5);
    expect(rim, 'the mirror image rim must be tracked').toBeDefined();
    const ref: TopoRef = { featureId: 'mir', type: 'edge', key: rim!.key, fingerprint: rim!.fingerprint, cardinality: 'one' };
    const fillet: FilletFeature = { id: 'fil', name: 'Rim fillet', kind: 'fillet', suppressed: false, target: 'blk', edges: [ref], radius: { expr: '0.5 mm' } };
    // Removed by a 0.5 mm fillet on the rim of a boss of radius R = 2. The material is inside the rim, so the removed
    // corner lies at radii R - f .. R: by Pappus, 2 pi [ (1 - pi/4) f^2 R + (pi/4 - 5/6) f^3 ]. (A hole's rim, with the
    // material outside it, has the opposite sign on the cubic term; see patterns.test.ts.)
    const f = 0.5;
    const R = 2;
    const removed = 2 * PI * ((1 - PI / 4) * f * f * R + (PI / 4 - 5 / 6) * f * f * f);

    const withFillet = { ...doc, features: [...doc.features, fillet] };
    const r3 = await regen.regenerate(withFillet, { generation: 2 });
    expect(r3.current.features.get('fil')).toEqual({ state: 'ok' });
    expect(volumeIn(r3.current, 'blk')).toBeCloseTo(8000 + 2 * bossVolume(3) - removed, 2);

    const r4 = await regen.regenerate(setParamExpr(withFillet, 'bh', '4 mm'), { generation: 3 });
    expect(r4.current.features.get('fil')).toEqual({ state: 'ok' });
    expect(r4.current.status).toBe('ok');
    expect(volumeIn(r4.current, 'blk')).toBeCloseTo(8000 + 2 * bossVolume(4) - removed, 2);
    expect(bodyIn(r4.current, 'blk').tracked.items.some((i) => i.kind === 'edge' && i.key.includes('#m'))).toBe(true);
  });
});
