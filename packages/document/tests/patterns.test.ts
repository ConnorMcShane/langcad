// Linear and circular patterns of holes and extrudes, and of whole bodies, on the real kernel. Volumes are hand
// calculations; the base is a centred 40 x 20 x 10 mm block, so the origin axis runs through the middle of it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { Feature, HoleFeature, ModelDocument, PatternFeature, PlaneRef, FilletFeature, TopoRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, circleSketch, pointSketch, rectangleFrom, topPlane, TOP, type PointSpec } from './support/mechanical-docs';

const PI = Math.PI;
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

function volumeIn(run: RegenResult, bodyId = 'blk'): number {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the current run`);
  return volumeOf(kernel, b.token);
}

/** Planar faces of a body whose centroid lies at `value` on axis `idx` (0 = x, 1 = y, 2 = z). */
function planarFacesAt(run: RegenResult, bodyId: string, idx: 0 | 1 | 2, value: number) {
  return run.bodies.get(bodyId)!.tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && Math.abs(i.fingerprint.centroid[idx] - value) < 1e-6);
}

function faceCount(run: RegenResult, bodyId = 'blk'): number {
  return run.bodies.get(bodyId)!.tracked.items.filter((i) => i.kind === 'face').length;
}


/** Holes of diameter `d` through the block at the sketch points, then a pattern of them. */
function holePatternDoc(points: readonly PointSpec[], d: string, spec: PatternFeature['spec'], w = 40, h = 20): ModelDocument {
  const base = centredBlock(w, h);
  const hole: HoleFeature = {
    id: 'hole',
    name: 'Holes',
    kind: 'hole',
    suppressed: false,
    target: 'blk',
    sketchId: 'sh',
    points: points.map((p) => p.id),
    diameter: { expr: d },
    depth: { kind: 'through' },
  };
  const pattern: PatternFeature = { id: 'pat', name: 'Pattern', kind: 'pattern', suppressed: false, seedFeatureIds: ['hole'], spec, target: 'blk' };
  return { ...base, features: [...base.features, pointSketch('sh', XY, points), hole, pattern] };
}

function withCount(doc: ModelDocument, count: string): ModelDocument {
  return {
    ...doc,
    features: doc.features.map((f) => (f.kind === 'pattern' && f.spec.type !== 'mirror' ? { ...f, spec: { ...f.spec, count: { expr: count } } } : f)),
  } as ModelDocument;
}

const at = (id: string, x: string, y: string): PointSpec => ({ id, x, y });

describe('patterns: hole patterns on the real kernel', () => {
  it('a linear pattern of 3 holes at 10 mm spacing along X: removed = 3 * pi r^2 * 10 = 120 pi', async () => {
    const doc = holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', {
      type: 'linear',
      axis: { kind: 'originAxis', axis: 'X' },
      count: { expr: '3' },
      spacing: { expr: '10 mm' },
    });
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(run.current.status).toBe('ok');
    // Holes at x = -10, 0 and 10 with r = 2: pi * 4 * 10 each.
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 3 * 40 * PI, 3);
    // Top, bottom, four sides and three walls.
    expect(faceCount(run.current)).toBe(9);
  });

  it('a full circle of 6 holes, 60 degrees apart, about the origin axis: removed = 6 * pi r^2 * 10 = 240 pi', async () => {
    const doc = holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', {
      type: 'circular',
      axis: { kind: 'originAxis', axis: 'Z' },
      count: { expr: '6' },
      angle: { expr: '360 deg' },
    });
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 6 * 40 * PI, 3);
    expect(faceCount(run.current)).toBe(12);
    // The block keeps its bounds: the holes are inside it.
    const b = run.current.bodies.get('blk')!.bounds as unknown as { min: number[]; max: number[] };
    expect(b.min[0]).toBeCloseTo(-20, 6);
    expect(b.max[0]).toBeCloseTo(20, 6);
    expect(b.min[1]).toBeCloseTo(-10, 6);
    expect(b.max[1]).toBeCloseTo(10, 6);
  });

  it('a partial circle of 3 holes over 90 degrees spans the ends: step = 45 degrees', async () => {
    const doc = holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', {
      type: 'circular',
      axis: { kind: 'originAxis', axis: 'Z' },
      count: { expr: '3' },
      angle: { expr: '90 deg' },
    });
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 3 * 40 * PI, 3);
  });

  it('an instance that misses the body is refused by its number, and the last good body stays', async () => {
    const regen = newRegen();
    const spec = { type: 'linear' as const, axis: { kind: 'originAxis' as const, axis: 'X' as const }, count: { expr: '2' }, spacing: { expr: '10 mm' } };
    const good = await regen.regenerate(holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', spec), { generation: 1 });
    expect(good.current.status).toBe('ok');
    // Count 4 at 20 mm: instance 2 at x = 10 is in the block, instance 3 at x = 30 is outside it.
    const bad = await regen.regenerate(
      holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', { ...spec, count: { expr: '4' }, spacing: { expr: '20 mm' } }),
      { generation: 2 },
    );
    const state = bad.current.features.get('pat');
    expect(state).toMatchObject({ state: 'error' });
    expect(state && state.state === 'error' ? state.message : '').toContain('instance 3 of 4');
    expect(state && state.state === 'error' ? state.message : '').toContain('does not touch the body');
    expect(bad.current.status).toBe('failed');
    expect(volumeOf(kernel, bad.viewport!.bodies.get('blk')!.token)).toBeCloseTo(8000 - 2 * 40 * PI, 3);
  });

  it('a count of 1, a zero spacing and a zero angle are refused in words', async () => {
    const regen = newRegen();
    const one = await regen.regenerate(
      holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '1' }, spacing: { expr: '10 mm' } }),
      { generation: 1 },
    );
    expect(one.current.features.get('pat')).toMatchObject({ state: 'error', code: 'PATTERN_COUNT' });
    const zeroSpacing = await regen.regenerate(
      holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '3' }, spacing: { expr: '0 mm' } }),
      { generation: 2 },
    );
    expect(zeroSpacing.current.features.get('pat')).toMatchObject({ state: 'error', code: 'PATTERN_SPACING' });
    const zeroAngle = await regen.regenerate(
      holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', { type: 'circular', axis: { kind: 'originAxis', axis: 'Z' }, count: { expr: '3' }, angle: { expr: '0 deg' } }),
      { generation: 3 },
    );
    expect(zeroAngle.current.features.get('pat')).toMatchObject({ state: 'error', code: 'PATTERN_ANGLE' });
  });

  it('a reference axis is refused: this build has no reference axis feature', async () => {
    const run = await newRegen().regenerate(
      holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', {
        type: 'linear',
        axis: { kind: 'referenceAxis', featureId: 'nope' },
        count: { expr: '3' },
        spacing: { expr: '10 mm' },
      }),
      { generation: 1 },
    );
    expect(run.current.features.get('pat')).toMatchObject({ state: 'error', code: 'AXIS_UNSUPPORTED' });
  });

  it('a pattern of holes, once edited, moves its instances: the spacing change moves the third hole', async () => {
    const regen = newRegen();
    const spec = { type: 'linear' as const, axis: { kind: 'originAxis' as const, axis: 'X' as const }, count: { expr: '3' }, spacing: { expr: '8 mm' } };
    const doc = holePatternDoc([at('h1', '-10 mm', '0 mm')], '4 mm', spec);
    const a = await regen.regenerate(doc, { generation: 1 });
    expect(a.current.status).toBe('ok');
    const wallX = (run: { current: RegenResult }) => {
      const body = run.current.bodies.get('blk')!;
      const walls = body.tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder');
      return walls.map((w) => w.fingerprint.centroid[0]).sort((x, y) => x - y);
    };
    const xsA = wallX(a);
    expect(xsA.length).toBe(3);
    expect(xsA[2]! - xsA[0]!).toBeCloseTo(16, 3);

    const b = await regen.regenerate(setSpacing(doc, '12 mm'), { generation: 2 });
    expect(b.current.status).toBe('ok');
    const xsB = wallX(b);
    expect(xsB[2]! - xsB[0]!).toBeCloseTo(24, 3);
    expect(volumeIn(b.current)).toBeCloseTo(8000 - 3 * 40 * PI, 3);
  });

  it('a fillet on the rim of instance 3 survives the count going from 6 to 8: its removed volume is the Pappus value', async () => {
    const regen = newRegen();
    const doc6 = holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', {
      type: 'circular',
      axis: { kind: 'originAxis', axis: 'Z' },
      count: { expr: '6' },
      angle: { expr: '360 deg' },
    });
    const first = await regen.regenerate(doc6, { generation: 1 });
    expect(first.current.status).toBe('ok');
    // Find the top rim of instance 3 by its stable name: the key of the edge between its top face and its wall.
    const rim = first.current.bodies.get('blk')!.tracked.items.find(
      (i) => i.kind === 'edge' && i.key.includes('lat:h1#3/') && i.fingerprint.centroid[2] > 9.5,
    );
    expect(rim, 'the instance 3 rim edge must be tracked').toBeDefined();
    const ref: TopoRef = { featureId: 'pat', type: 'edge', key: rim!.key, fingerprint: rim!.fingerprint, cardinality: 'one' };
    const fillet: FilletFeature = { id: 'fil', name: 'Rim fillet', kind: 'fillet', suppressed: false, target: 'blk', edges: [ref], radius: { expr: '0.5 mm' } };
    const withFillet6 = { ...doc6, features: [...doc6.features, fillet] };
    const r6 = await regen.regenerate(withFillet6, { generation: 2 });
    expect(r6.current.features.get('fil')).toEqual({ state: 'ok' });
    // Removed by the fillet, from the hole of radius R = 2 with f = 0.5: 2 pi [ (1 - pi/4) f^2 R + (5/6 - pi/4) f^3 ].
    const f = 0.5;
    const R = 2;
    const fillet1 = 2 * PI * ((1 - PI / 4) * f * f * R + (5 / 6 - PI / 4) * f * f * f);
    expect(volumeIn(r6.current)).toBeCloseTo(8000 - 6 * 40 * PI - fillet1, 2);

    // Count 6 -> 8: instance 3 keeps its name, so the fillet's edge is still found.
    const r8 = await regen.regenerate(withCount(withFillet6, '8'), { generation: 3 });
    expect(r8.current.features.get('fil')).toEqual({ state: 'ok' });
    expect(r8.current.status).toBe('ok');
    expect(volumeIn(r8.current)).toBeCloseTo(8000 - 8 * 40 * PI - fillet1, 2);
    expect(r8.current.bodies.get('blk')!.tracked.items.some((i) => i.kind === 'edge' && i.key.includes('lat:h1#3/'))).toBe(true);
  });

  it('a fillet larger than the adjacent wall is refused, and the last good body stays', async () => {
    const regen = newRegen();
    const doc = holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', {
      type: 'circular',
      axis: { kind: 'originAxis', axis: 'Z' },
      count: { expr: '6' },
      angle: { expr: '360 deg' },
    });
    const good = await regen.regenerate(doc, { generation: 1 });
    const rim = good.current.bodies.get('blk')!.tracked.items.find((i) => i.kind === 'edge' && i.key.includes('lat:h1#3/') && i.fingerprint.centroid[2] > 9.5)!;
    const ref: TopoRef = { featureId: 'pat', type: 'edge', key: rim.key, fingerprint: rim.fingerprint, cardinality: 'one' };
    // A 2 mm hole has a 2 mm radius: a 3 mm fillet cannot fit the rim.
    const big: FilletFeature = { id: 'fil', name: 'Rim fillet', kind: 'fillet', suppressed: false, target: 'blk', edges: [ref], radius: { expr: '3 mm' } };
    const bad = await regen.regenerate({ ...doc, features: [...doc.features, big] }, { generation: 2 });
    const state = bad.current.features.get('fil');
    expect(state).toMatchObject({ state: 'error' });
    expect(bad.current.status).toBe('failed');
    expect(volumeOf(kernel, bad.viewport!.bodies.get('blk')!.token)).toBeCloseTo(8000 - 6 * 40 * PI, 3);
  });
});

/** A centre hole of d = 4 mm at the origin, then six satellite holes about it. The axis comes from the centre hole. */
function boreDoc(axis: 'cylinder' | 'edge', ref: TopoRef | undefined): ModelDocument {
  const base = centredBlock(40, 20);
  const centre: HoleFeature = { id: 'hc', name: 'Bore', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'sc', points: ['c0'], diameter: { expr: '4 mm' }, depth: { kind: 'through' } };
  const satellite: HoleFeature = { id: 'hole', name: 'Satellites', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'sh', points: ['h1'], diameter: { expr: '4 mm' }, depth: { kind: 'through' } };
  const axisRef = axis === 'cylinder' && ref ? { kind: 'cylinder' as const, face: ref } : axis === 'edge' && ref ? { kind: 'edge' as const, edge: ref } : { kind: 'originAxis' as const, axis: 'Z' as const };
  const pattern: PatternFeature = {
    id: 'pat',
    name: 'Satellite pattern',
    kind: 'pattern',
    suppressed: false,
    seedFeatureIds: ['hole'],
    spec: { type: 'circular', axis: axisRef, count: { expr: '6' }, angle: { expr: '360 deg' } },
    target: 'blk',
  };
  return {
    ...base,
    features: [...base.features, pointSketch('sc', XY, [at('c0', '0 mm', '0 mm')]), pointSketch('sh', XY, [at('h1', '7 mm', '0 mm')]), centre, satellite, pattern],
  };
}

describe('patterns: an instance that overhangs the edge of the body', () => {
  it('a hole instance that straddles the x = 20 edge is allowed, because it removes material: it removes the segment inside the block', async () => {
    // Seed at x = 17 (fully inside, removed 40 pi). Instance 2 at x = 21.5, 4.5 mm on: its centre is 1.5 mm outside the
    // edge, so the part inside is the minor segment at distance d = 1.5 from the centre, with r = 2.
    const r = 2;
    const d = 1.5;
    const segment = r * r * Math.acos(d / r) - d * Math.sqrt(r * r - d * d);
    const doc = holePatternDoc([at('h1', '17 mm', '0 mm')], '4 mm', {
      type: 'linear',
      axis: { kind: 'originAxis', axis: 'X' },
      count: { expr: '2' },
      spacing: { expr: '4.5 mm' },
    });
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 40 * PI - 10 * segment, 2);
    // The overhanging wall is a partial cylinder: its centroid lies inside the block, on the x < 20 side.
    const overhang = run.current.bodies.get('blk')!.tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder' && i.fingerprint.centroid[0] > 19);
    expect(overhang).toHaveLength(1);
    expect(overhang[0]!.fingerprint.centroid[0]).toBeLessThan(20);
  });
});

describe('patterns: a pattern of a cut extrude', () => {
  it('a 5 mm pocket of radius 1 cut from the top, patterned 3 times along X at 10 mm: removed = 3 * pi * 1^2 * 5 = 15 pi', async () => {
    const base = centredBlock(40, 20);
    const pocket: Feature = {
      id: 'pocket',
      name: 'Pocket',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 'spk', outer: ['spkr'], holes: [] }],
      direction: { kind: 'oneSide', flip: true },
      extent: { kind: 'blind', distance: { expr: '5 mm' } },
      operation: 'cut',
      target: 'blk',
    };
    const pattern: PatternFeature = {
      id: 'pat',
      name: 'Pocket row',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: ['pocket'],
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '3' }, spacing: { expr: '10 mm' } },
      target: 'blk',
    };
    const doc: ModelDocument = { ...base, features: [...base.features, topPlane(), circleSketch('spk', TOP, -10, 0, 1), pocket, pattern] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pocket')).toEqual({ state: 'ok' });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 15 * PI, 3);
    // Each pocket has a flat floor at z = 5 whose outward normal is +Z. The four side faces are also centred at z = 5,
    // but their normals are horizontal, so only the floors pass this filter.
    const floors = planarFacesAt(run.current, 'blk', 2, 5).filter((i) => i.fingerprint.axis !== undefined && Math.abs(i.fingerprint.axis[2]! - 1) < 1e-9);
    expect(floors).toHaveLength(3);
  });
});

describe('patterns: axes from a cylindrical face and from a circular edge', () => {
  it('a circular pattern about the axis of a cylindrical face: 6 satellites about the centre bore', async () => {
    const regen = newRegen();
    // The centre bore alone: find its wall by its stable name, then pattern about it.
    const bore = await regen.regenerate(boreDoc('cylinder', undefined), { generation: 1 });
    expect(bore.current.status).toBe('ok');
    const wall = bore.current.bodies.get('blk')!.tracked.items.find((i) => i.kind === 'face' && i.key.includes('lat:c0/') && i.fingerprint.geom === 'cylinder');
    expect(wall, 'the bore wall must be tracked').toBeDefined();
    const ref: TopoRef = { featureId: 'hc', type: 'face', key: wall!.key, fingerprint: wall!.fingerprint, cardinality: 'one' };
    const run = await regen.regenerate(boreDoc('cylinder', ref), { generation: 2 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    // Bore 40 pi, then six satellites of 40 pi each.
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 7 * 40 * PI, 2);
    expect(faceCount(run.current)).toBe(6 + 7);
  });

  it('a circular pattern about a circular edge: the top rim of the centre bore gives the same satellites', async () => {
    const regen = newRegen();
    const bore = await regen.regenerate(boreDoc('edge', undefined), { generation: 1 });
    expect(bore.current.status).toBe('ok');
    const rim = bore.current.bodies.get('blk')!.tracked.items.find((i) => i.kind === 'edge' && i.key.includes('lat:c0/') && i.fingerprint.geom === 'circle' && i.fingerprint.centroid[2] > 9.5);
    expect(rim, 'the bore rim must be tracked').toBeDefined();
    const ref: TopoRef = { featureId: 'hc', type: 'edge', key: rim!.key, fingerprint: rim!.fingerprint, cardinality: 'one' };
    const run = await regen.regenerate(boreDoc('edge', ref), { generation: 2 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 7 * 40 * PI, 2);
  });
});

describe('patterns: extrudes that join, and whole bodies', () => {
  it('a boss joined to the top face, patterned 6 times about the origin axis: adds 6 * 2 x 2 x 3 mm', async () => {
    const base = centredBlock(40, 20);
    const boss: Feature = {
      id: 'boss',
      name: 'Boss',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 'sq', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '3 mm' } },
      operation: 'join',
      target: 'blk',
    };
    const pattern: PatternFeature = {
      id: 'pat',
      name: 'Boss pattern',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: ['boss'],
      spec: { type: 'circular', axis: { kind: 'originAxis', axis: 'Z' }, count: { expr: '6' }, angle: { expr: '360 deg' } },
      target: 'blk',
    };
    const doc: ModelDocument = {
      ...base,
      features: [
        ...base.features,
        topPlane(),
        rectangleFrom('sq', TOP, '6 mm', '-1 mm', '2 mm', '2 mm'),
        boss,
        pattern,
      ],
    };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    // 8000 plus six 2 x 2 x 3 bosses on the top face.
    expect(volumeIn(run.current)).toBeCloseTo(8000 + 6 * 12, 3);
    expect(run.current.status).toBe('ok');
  });

  it('a whole body patterned linearly: two copies 30 mm apart overlap by 10 x 20 x 10, so the volume is 14000', async () => {
    const base = centredBlock(40, 20);
    const pattern: PatternFeature = {
      id: 'pat',
      name: 'Body pattern',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: [],
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '2' }, spacing: { expr: '30 mm' } },
      target: 'blk',
    };
    const run = await newRegen().regenerate({ ...base, features: [...base.features, pattern] }, { generation: 1 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(2 * 8000 - 10 * 20 * 10, 3);
    const b = run.current.bodies.get('blk')!.bounds as unknown as { min: number[]; max: number[] };
    expect(b.min[0]).toBeCloseTo(-20, 6);
    expect(b.max[0]).toBeCloseTo(50, 6);
  });

  it('a body copy that does not touch the body is refused by its number', async () => {
    const base = centredBlock(40, 20);
    const pattern: PatternFeature = {
      id: 'pat',
      name: 'Body pattern',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: [],
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '2' }, spacing: { expr: '60 mm' } },
      target: 'blk',
    };
    const run = await newRegen().regenerate({ ...base, features: [...base.features, pattern] }, { generation: 1 });
    const state = run.current.features.get('pat');
    expect(state).toMatchObject({ state: 'error', code: 'PATTERN_INSTANCE_MISSES' });
    expect(state && state.state === 'error' ? state.message : '').toContain('instance 2 of 2');
  });

  it('a pattern of an extrude that makes a new body is refused in words', async () => {
    const base = centredBlock(40, 20);
    const other: Feature = {
      id: 'nb',
      name: 'New body',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 'sq', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '3 mm' } },
      operation: 'newBody',
    };
    const pattern: PatternFeature = {
      id: 'pat',
      name: 'Pattern',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: ['nb'],
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '2' }, spacing: { expr: '10 mm' } },
      target: 'blk',
    };
    const doc: ModelDocument = { ...base, features: [...base.features, topPlane(), rectangleFrom('sq', TOP, '6 mm', '-1 mm', '2 mm', '2 mm'), other, pattern] };
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('pat')).toMatchObject({ state: 'error', code: 'PATTERN_NEW_BODY' });
  });
});

describe('patterns: the same operation again, and the timing of a large circular pattern', () => {
  it('repeating the same pattern edit leaves the live kernel handles unchanged after the first cycle', async () => {
    const regen = newRegen();
    const doc = holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', {
      type: 'circular',
      axis: { kind: 'originAxis', axis: 'Z' },
      count: { expr: '6' },
      angle: { expr: '360 deg' },
    });
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      const run = await regen.regenerate(withCount(doc, i % 2 === 0 ? '6' : '8'), { generation: i + 1 });
      expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
      seen.push(kernel.session.stats().liveHandles);
    }
    expect(seen.slice(2)).toEqual([seen[2], seen[2], seen[2], seen[2]]);
  });

  it('disposing the regenerator after a pattern returns the live kernel handles to the level before it ran', async () => {
    const before = kernel.session.stats().liveHandles;
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(
      holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', { type: 'circular', axis: { kind: 'originAxis', axis: 'Z' }, count: { expr: '6' }, angle: { expr: '360 deg' } }),
      { generation: 1 },
    );
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    await regen.dispose();
    expect(kernel.session.stats().liveHandles).toBe(before);
  });

  it('a circular pattern of 50 holes is timed: 50 holes of d = 2 mm on a 30 mm radius in a 100 x 100 mm block', async () => {
    // The kernel is wrapped to count the booleans. The seed hole is a feature of its own and cuts once; the 49 other
    // holes are one body boolean, and their 49 cutters are fused among themselves in 48 fuses. Counts are checked; the
    // seconds are reported, with a loose bound.
    const calls = { cut: 0, fuse: 0 };
    const counted = new Proxy(kernel, {
      get(target, prop) {
        if (prop === 'run') {
          return (op: { op: string; kind?: string }, inputs: readonly unknown[], options: unknown) => {
            if (op.op === 'boolean' && op.kind === 'cut') calls.cut++;
            if (op.op === 'boolean' && op.kind === 'fuse') calls.fuse++;
            return target.run(op as never, inputs as never, options as never);
          };
        }
        const v: unknown = Reflect.get(target, prop);
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }) as unknown as RealKernel;
    const regen = new Regenerator({ kernel: counted, solver: new FakeSolver() });
    regens.push(regen);
    const doc = holePatternDoc([at('h1', '30 mm', '0 mm')], '2 mm', { type: 'circular', axis: { kind: 'originAxis', axis: 'Z' }, count: { expr: '50' }, angle: { expr: '360 deg' } }, 100, 100);
    const started = Date.now();
    const run = await regen.regenerate(doc, { generation: 1 });
    const seconds = (Date.now() - started) / 1000;
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    // Each hole removes pi * 1^2 * 10 = 10 pi.
    expect(volumeIn(run.current)).toBeCloseTo(100 * 100 * 10 - 50 * 10 * PI, 2);
    expect(faceCount(run.current)).toBe(6 + 50);
    expect(calls.cut).toBe(2);
    expect(calls.fuse).toBe(48);
    expect(seconds).toBeLessThan(120);
  }, 180_000);
});

describe('patterns: save and load', () => {
  it('a document with a pattern round-trips through JSON and regenerates to the same volume', async () => {
    const doc = holePatternDoc([at('h1', '7 mm', '0 mm')], '4 mm', { type: 'circular', axis: { kind: 'originAxis', axis: 'Z' }, count: { expr: '6' }, angle: { expr: '360 deg' } });
    const loaded = JSON.parse(JSON.stringify(doc)) as ModelDocument;
    expect(loaded).toEqual(doc);
    const run = await newRegen().regenerate(loaded, { generation: 1 });
    expect(volumeIn(run.current)).toBeCloseTo(8000 - 6 * 40 * PI, 3);
  });
});

// Helpers used by the tests above.
function setSpacing(doc: ModelDocument, expr: string): ModelDocument {
  return {
    ...doc,
    features: doc.features.map((f) => (f.kind === 'pattern' && f.spec.type === 'linear' ? { ...f, spec: { ...f.spec, spacing: { expr } } } : f)),
  } as ModelDocument;
}
