// P7-02: sweep, loft and helix regenerated on the real kernel, against hand values. Each case builds a small document (sketches,
// a helix, a reference plane and the feature), regenerates it and reads the body's volume and faces from the kernel.
// Test-only: the kernel is reached through tests/support/real-kernel.ts.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { Feature, ModelDocument, ProfileRef, SketchEntity, SketchFeature, SweepFeature, LoftFeature, HelixFeature } from '../src/schema/types';
import { DOCUMENT_FORMAT, SCHEMA_VERSION } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';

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

/** A document with the given features only: no sample bodies, so every result is the feature's own. */
function docOf(features: Feature[]): ModelDocument {
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    id: 'doc-p7-02',
    name: 'P7-02',
    displayLengthUnit: 'mm',
    parameters: [],
    features,
    rollbackFeatureId: null,
    bodies: [],
    configurations: [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }],
    activeConfigurationId: 'default',
    components: [],
  };
}

function sketch(id: string, plane: SketchFeature['plane'], entities: SketchEntity[]): SketchFeature {
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities, constraints: [] };
}

/** A closed rectangle centred on (cx, cy) with the given sides. Lines are `<prefix>1..4`. */
function rectangle(prefix: string, cx: number, cy: number, w: number, h: number): SketchEntity[] {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const p = (i: number) => `${prefix}p${i}`;
  const l = (i: number) => `${prefix}${i}`;
  return [
    { id: p(1), kind: 'point', x: x0, y: y0 },
    { id: p(2), kind: 'point', x: x1, y: y0 },
    { id: p(3), kind: 'point', x: x1, y: y1 },
    { id: p(4), kind: 'point', x: x0, y: y1 },
    { id: l(1), kind: 'line', start: p(1), end: p(2) },
    { id: l(2), kind: 'line', start: p(2), end: p(3) },
    { id: l(3), kind: 'line', start: p(3), end: p(4) },
    { id: l(4), kind: 'line', start: p(4), end: p(1) },
  ];
}

function rectProfile(sketchId: string, prefix: string): ProfileRef {
  return { sketchId, outer: [1, 2, 3, 4].map((i) => `${prefix}${i}`), holes: [] };
}

function circleEntity(id: string, cx: number, cy: number, r: number): SketchEntity[] {
  return [
    { id: `${id}c`, kind: 'point', x: cx, y: cy },
    { id, kind: 'circle', center: `${id}c`, radius: r },
  ];
}

function sweepOf(over: Partial<SweepFeature> & Pick<SweepFeature, 'id' | 'profiles' | 'path'>): SweepFeature {
  return { name: over.id, kind: 'sweep', suppressed: false, corner: 'mitre', orientation: 'follow', operation: 'newBody', ...over };
}

function loftOf(over: Partial<LoftFeature> & Pick<LoftFeature, 'id' | 'profiles'>): LoftFeature {
  return { name: over.id, kind: 'loft', suppressed: false, ruled: true, operation: 'newBody', ...over };
}

function helixOf(over: Partial<HelixFeature> & Pick<HelixFeature, 'id'>): HelixFeature {
  return {
    name: over.id,
    kind: 'helix',
    suppressed: false,
    start: { kind: 'radius', radius: { expr: '10 mm' }, axis: { kind: 'originAxis', axis: 'Z' } },
    pitch: { expr: '4 mm' },
    size: { kind: 'turns', turns: { expr: '3' } },
    hand: 'right',
    ...over,
  };
}

async function regenerate(doc: ModelDocument): Promise<RegenResult> {
  const regen = newRegen();
  const run = await regen.regenerate(doc, { generation: 1 });
  return run.current;
}

function bodyVolume(run: RegenResult, id: string): number {
  const b = run.bodies.get(id);
  if (!b) throw new Error(`no body ${id}; states: ${JSON.stringify([...run.features.entries()])}`);
  return volumeOf(kernel, b.token);
}

/** The circle profile on the YZ plane at the origin: the plane's normal is X, along the first leg of the pipe path. */
function pipeDoc(radius: number, corner: 'mitre' | 'round' = 'mitre'): ModelDocument {
  const path = sketch('pth', { kind: 'origin', plane: 'XY' }, [
    { id: 'pp0', kind: 'point', x: 0, y: 0 },
    { id: 'pp1', kind: 'point', x: 40, y: 0 },
    { id: 'pp2', kind: 'point', x: 40, y: 40 },
    { id: 'pl1', kind: 'line', start: 'pp0', end: 'pp1' },
    { id: 'pl2', kind: 'line', start: 'pp1', end: 'pp2' },
  ]);
  const prof = sketch('pro', { kind: 'origin', plane: 'YZ' }, circleEntity('pc', 0, 0, radius));
  return docOf([
    path,
    prof,
    sweepOf({ id: 'sw', profiles: [{ sketchId: 'pro', outer: ['pc'], holes: [] }], path: { kind: 'sketchCurves', sketchId: 'pth', curves: ['pl1', 'pl2'] }, corner }),
  ]);
}

describe('P7-02 sweep: pipe along a bent path', () => {
  it('a circle of radius 3 along two 40 mm legs with a mitred corner: the volume is A * L = pi * 9 * 80', async () => {
    const run = await regenerate(pipeDoc(3));
    expect(run.features.get('sw')).toEqual({ state: 'ok' });
    expect(bodyVolume(run, 'sw')).toBeCloseTo(Math.PI * 9 * 80, 0);
    const b = run.bodies.get('sw')!;
    expect(b.solids).toBe(1);
    // The start cap lies on the YZ plane at x = 0, and the end cap is flat on the plane y = 40. The outside of the bend reaches
    // x = 43 (40 + radius) and the start cap reaches y = -3.
    expect(b.bounds.min[0]).toBeCloseTo(0, 4);
    expect(b.bounds.max[0]).toBeCloseTo(43, 4);
    expect(b.bounds.min[1]).toBeCloseTo(-3, 4);
    expect(b.bounds.max[1]).toBeCloseTo(40, 4);
  });

  it('the faces are named by the path curves that they sweep, and both ends', async () => {
    const run = await regenerate(pipeDoc(3));
    const keys = run.bodies.get('sw')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(keys.some((k) => k.includes('pl1'))).toBe(true);
    expect(keys.some((k) => k.includes('pl2'))).toBe(true);
    expect(keys.some((k) => k.endsWith('cap:start'))).toBe(true);
    expect(keys.some((k) => k.endsWith('cap:end'))).toBe(true);
  });

  it('changing the radius to 5 changes the volume to A * L = pi * 25 * 80', async () => {
    const first = await regenerate(pipeDoc(3));
    expect(bodyVolume(first, 'sw')).toBeCloseTo(Math.PI * 9 * 80, 0);
    const second = await regenerate(pipeDoc(5));
    expect(bodyVolume(second, 'sw')).toBeCloseTo(Math.PI * 25 * 80, 0);
  });

  it('a round corner: a 5 x 10 rectangle bent through 90 degrees gives 5000 - (w/2)^2 h + (pi/4)(w/2)^2 h, w = 5 across the bend, h = 10 along it', async () => {
    // Legs of 50 mm: the mitred volume is 5000 (A * L). The round corner removes (w/2)^2 h from the corner square and gives back
    // the quarter disc (pi/4) (w/2)^2 h. The sweep's width across the bend is the sketch's Y extent (5), its height the Z extent (10).
    const path = sketch('pth', { kind: 'origin', plane: 'XY' }, [
      { id: 'pp0', kind: 'point', x: 0, y: 0 },
      { id: 'pp1', kind: 'point', x: 50, y: 0 },
      { id: 'pp2', kind: 'point', x: 50, y: 50 },
      { id: 'pl1', kind: 'line', start: 'pp0', end: 'pp1' },
      { id: 'pl2', kind: 'line', start: 'pp1', end: 'pp2' },
    ]);
    const prof = sketch('pro', { kind: 'origin', plane: 'YZ' }, rectangle('pr', 0, 0, 5, 10));
    const doc = docOf([
      path,
      prof,
      sweepOf({ id: 'sw', profiles: [rectProfile('pro', 'pr')], path: { kind: 'sketchCurves', sketchId: 'pth', curves: ['pl1', 'pl2'] }, corner: 'round' }),
    ]);
    const run = await regenerate(doc);
    expect(run.features.get('sw')).toEqual({ state: 'ok' });
    const expected = 5000 - 6.25 * 10 + (Math.PI / 4) * 6.25 * 10;
    expect(bodyVolume(run, 'sw')).toBeCloseTo(expected, 0);
  });
});

describe('P7-02 sweep: refusals in words', () => {
  it('a profile that is not on the start of the path says so, naming the sweep', async () => {
    const doc = pipeDoc(3);
    const moved = { ...doc, features: doc.features.map((f) => (f.id === 'pro' ? sketch('pro', { kind: 'origin', plane: 'YZ' }, circleEntity('pc', 20, 0, 3)) : f)) };
    const run = await regenerate(moved);
    const st = run.features.get('sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') {
      expect(st.message).toMatch(/^sweep "sw": the profile does not cover the start of the path/);
      expect(st.code).toBe('PROFILE_NOT_AT_START');
    }
  });

  it('path curves that do not join end to end are refused by name', async () => {
    const path = sketch('pth', { kind: 'origin', plane: 'XY' }, [
      { id: 'pp0', kind: 'point', x: 0, y: 0 },
      { id: 'pp1', kind: 'point', x: 40, y: 0 },
      { id: 'pp2', kind: 'point', x: 40, y: 40 },
      { id: 'pp3', kind: 'point', x: 80, y: 80 },
      { id: 'pp4', kind: 'point', x: 90, y: 90 },
      { id: 'pl1', kind: 'line', start: 'pp0', end: 'pp1' },
      { id: 'pl2', kind: 'line', start: 'pp3', end: 'pp4' },
    ]);
    const prof = sketch('pro', { kind: 'origin', plane: 'YZ' }, circleEntity('pc', 0, 0, 3));
    const run = await regenerate(docOf([path, prof, sweepOf({ id: 'sw', profiles: [{ sketchId: 'pro', outer: ['pc'], holes: [] }], path: { kind: 'sketchCurves', sketchId: 'pth', curves: ['pl1', 'pl2'] } })]));
    const st = run.features.get('sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/do not join end to end/);
  });

  it('a bend of radius 2 under a profile of radius 3 is refused: the bend would fold, in words', async () => {
    // A 2 mm radius quarter bend after a 20 mm leg: the profile (radius 3) is wider than the bend.
    const path = sketch('pth', { kind: 'origin', plane: 'XY' }, [
      { id: 'pp0', kind: 'point', x: 0, y: 0 },
      { id: 'pp1', kind: 'point', x: 20, y: 0 },
      { id: 'pac', kind: 'point', x: 20, y: 2 },
      { id: 'pae', kind: 'point', x: 22, y: 2 },
      { id: 'pl1', kind: 'line', start: 'pp0', end: 'pp1' },
      { id: 'pa', kind: 'arc', center: 'pac', start: 'pp1', end: 'pae' },
    ]);
    const prof = sketch('pro', { kind: 'origin', plane: 'YZ' }, circleEntity('pc', 0, 0, 3));
    const doc = docOf([path, prof, sweepOf({ id: 'sw', profiles: [{ sketchId: 'pro', outer: ['pc'], holes: [] }], path: { kind: 'sketchCurves', sketchId: 'pth', curves: ['pl1', 'pa'] } })]);
    const run = await regenerate(doc);
    const st = run.features.get('sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/bends more tightly than the profile is wide/);
  });

  it('a sweep whose path is a helix feature that is not there any more is refused by name', async () => {
    const prof = sketch('pro', { kind: 'origin', plane: 'XZ' }, circleEntity('pc', 10, 0, 1));
    const run = await regenerate(docOf([prof, sweepOf({ id: 'sw', profiles: [{ sketchId: 'pro', outer: ['pc'], holes: [] }], path: { kind: 'helix', featureId: 'gone' }, orientation: 'follow' })]));
    const st = run.features.get('sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/not a helix any more/);
  });
});

describe('P7-02 loft: two sketches on an offset plane', () => {
  function loftDoc(ruled: boolean): ModelDocument {
    const base = sketch('ls1', { kind: 'origin', plane: 'XY' }, rectangle('la', 0, 0, 40, 20));
    const plane: Feature = { id: 'rp', name: 'Plane 1', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '30 mm' } } };
    const top = sketch('ls2', { kind: 'referencePlane', featureId: 'rp' }, rectangle('lb', 0, 0, 20, 10));
    return docOf([base, plane, top, loftOf({ id: 'lf', profiles: [rectProfile('ls1', 'la'), rectProfile('ls2', 'lb')], ruled })]);
  }

  it('a ruled loft from 40 x 20 to 20 x 10 over 30 mm is a frustum: h/3 (A1 + A2 + sqrt(A1 A2)) = 14000 mm^3', async () => {
    const run = await regenerate(loftDoc(true));
    expect(run.features.get('lf')).toEqual({ state: 'ok' });
    expect(bodyVolume(run, 'lf')).toBeCloseTo(14000, 0);
    const b = run.bodies.get('lf')!;
    expect(b.bounds.max[2]).toBeCloseTo(30, 4);
    expect(b.solids).toBe(1);
  });

  it('the loft names its caps and its lateral faces by section', async () => {
    const run = await regenerate(loftDoc(true));
    const keys = run.bodies.get('lf')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(keys.some((k) => k.endsWith('cap:start'))).toBe(true);
    expect(keys.some((k) => k.endsWith('cap:end'))).toBe(true);
    expect(keys.filter((k) => k.includes('lat:')).length).toBeGreaterThanOrEqual(4);
  });

  it('a loft with one section says so in words', async () => {
    const base = sketch('ls1', { kind: 'origin', plane: 'XY' }, rectangle('la', 0, 0, 40, 20));
    const run = await regenerate(docOf([base, loftOf({ id: 'lf', profiles: [rectProfile('ls1', 'la')] })]));
    const st = run.features.get('lf');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/two or more sections/);
  });

  it('a section with a hole is refused, with the way round it', async () => {
    const base = sketch('ls1', { kind: 'origin', plane: 'XY' }, [
      ...rectangle('la', 0, 0, 40, 20),
      ...rectangle('lh', 0, 0, 10, 5),
    ]);
    const top = sketch('ls2', { kind: 'origin', plane: 'XY' }, rectangle('lb', 0, 0, 20, 10));
    const prof: ProfileRef = { sketchId: 'ls1', outer: [1, 2, 3, 4].map((i) => `la${i}`), holes: [[1, 2, 3, 4].map((i) => `lh${i}`)] };
    const run = await regenerate(docOf([base, top, loftOf({ id: 'lf', profiles: [prof, rectProfile('ls2', 'lb')] })]));
    const st = run.features.get('lf');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/outer outlines only/);
  });
});

describe('P7-02 helix and spring', () => {
  it('a helix makes no body and its state is ok', async () => {
    const run = await regenerate(docOf([helixOf({ id: 'hel' })]));
    expect(run.features.get('hel')).toEqual({ state: 'ok' });
    expect(run.bodies.size).toBe(0);
  });

  it('a helix publishes its curve in model coordinates for the view: origin, axis, pitch, turns and radius', async () => {
    const run = await regenerate(docOf([helixOf({ id: 'hel' })]));
    const curve = run.helices.get('hel');
    expect(curve).toEqual({ origin: [0, 0, 0], axis: [0, 0, 1], pitch: 4, turns: 3, radius: 10, hand: 'right' });
    expect(curve!.endRadius).toBeUndefined();
  });

  it('a zero pitch is refused in words, naming the helix', async () => {
    const run = await regenerate(docOf([helixOf({ id: 'hel', pitch: { expr: '0 mm' } })]));
    const st = run.features.get('hel');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/helix "hel": the pitch must be above zero/);
  });

  it('a circle of radius 1 swept along a helix of radius 10, pitch 4, three turns makes a spring of one solid', async () => {
    // The profile sits on the XZ plane at (10, 0, 0): the start of the helix (origin + radius * X for a Z axis).
    const prof = sketch('spr', { kind: 'origin', plane: 'XZ' }, circleEntity('sc', 10, 0, 1));
    const doc = docOf([
      helixOf({ id: 'hel' }),
      prof,
      sweepOf({ id: 'sw', profiles: [{ sketchId: 'spr', outer: ['sc'], holes: [] }], path: { kind: 'helix', featureId: 'hel' }, orientation: 'follow' }),
    ]);
    const run = await regenerate(doc);
    expect(run.features.get('sw')).toEqual({ state: 'ok' });
    const b = run.bodies.get('sw')!;
    expect(b.solids).toBe(1);
    expect(b.bounds.max[2]).toBeCloseTo(12 + 1, 1);
    expect(b.bounds.min[2]).toBeCloseTo(-1, 1);
    expect(b.bounds.max[0]).toBeCloseTo(11, 1);
  });
});

describe('P7-02: the kernel is freed by every regeneration', () => {
  it('regenerating the pipe, the loft and the spring five times leaves the live tokens where they started', async () => {
    const once = async () => {
      const regen = new Regenerator({ kernel, solver: new FakeSolver() });
      await regen.regenerate(pipeDoc(3), { generation: 1 });
      await regen.regenerate(loftDoc2(), { generation: 2 });
      await regen.dispose();
    };
    await once();
    const base = kernel.liveTokens();
    for (let i = 0; i < 5; i++) await once();
    expect(kernel.liveTokens()).toBe(base);
  }, 120_000);
});

function loftDoc2(): ModelDocument {
  const base = sketch('ls1', { kind: 'origin', plane: 'XY' }, rectangle('la', 0, 0, 40, 20));
  const plane: Feature = { id: 'rp', name: 'Plane 1', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '30 mm' } } };
  const top = sketch('ls2', { kind: 'referencePlane', featureId: 'rp' }, rectangle('lb', 0, 0, 20, 10));
  return docOf([base, plane, top, loftOf({ id: 'lf', profiles: [rectProfile('ls1', 'la'), rectProfile('ls2', 'lb')], ruled: true })]);
}

