// P8-02: thicken, draft, rib and surface regenerated on the real kernel, against hand values. Each case builds a small document (the
// sketches, a box or an L-shaped extrude, and the feature), regenerates it and reads the body's volume, area, bounds and faces from
// the kernel. Refusals are checked by their typed code and by the feature's name in the message.
// Test-only: the kernel is reached through tests/support/real-kernel.ts.

import { modelMeaning } from '../src/testing/same-model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TopoRef } from '../src/schema/types';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { DraftFeature, ExtrudeFeature, Feature, ModelDocument, RibFeature, SketchEntity, SketchFeature, SurfaceFeature, ThickenFeature } from '../src/schema/types';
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

async function regenerate(doc: ModelDocument): Promise<RegenResult> {
  const regen = newRegen();
  const run = await regen.regenerate(doc, { generation: 1 });
  return run.current;
}

function docOf(features: Feature[]): ModelDocument {
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    id: 'doc-p8-02',
    name: 'P8-02',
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

/** A sketch on the XY plane (normal +Z): points, and the lines joining the points given in order. */
function sketchOf(id: string, prefix: string, pts: [number, number][], closed: boolean): SketchFeature {
  const entities: SketchEntity[] = pts.map(([x, y], i) => ({ id: `${prefix}p${i}`, kind: 'point', x, y }));
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    entities.push({ id: `${prefix}${i + 1}`, kind: 'line', start: `${prefix}p${i}`, end: `${prefix}p${(i + 1) % pts.length}` });
  }
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities, constraints: [] };
}

const lineIds = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

/** The box: a 40 x 20 rectangle extruded 10 mm up from the XY plane (sketch "bx", lines b1..b4, body "f2"). */
const BOX: [number, number][] = [
  [0, 0],
  [40, 0],
  [40, 20],
  [0, 20],
];
/** An L: 40 x 10 along the bottom and a 20 x 10 tower on its left, 600 mm^2 in section. */
const L: [number, number][] = [
  [0, 0],
  [40, 0],
  [40, 10],
  [20, 10],
  [20, 20],
  [0, 20],
];

function extrudeOf(id: string, sketchId: string, n: number, depth: string): ExtrudeFeature {
  return {
    id,
    name: `Extrude ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer: lineIds(sketchId === 'bx' ? 'b' : 'l', n), holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: depth } },
    operation: 'newBody',
  };
}

/** A face reference by its key and its plane (the fingerprint the kernel reports for a flat face). */
function planeFace(featureId: string, key: string, centroid: [number, number, number], axis: [number, number, number], area: number): TopoRef {
  return { featureId, type: 'face', key, fingerprint: { type: 'face', geom: 'plane', area, centroid, axis }, cardinality: 'one' };
}

const topOf = (featureId: string): TopoRef => planeFace(featureId, `${featureId}/cap:top`, [20, 10, 10], [0, 0, 1], 800);
const wallsOfBox = (featureId: string): TopoRef[] => [
  planeFace(featureId, `${featureId}/lat:b1`, [20, 0, 5], [0, -1, 0], 400),
  planeFace(featureId, `${featureId}/lat:b2`, [40, 10, 5], [1, 0, 0], 200),
  planeFace(featureId, `${featureId}/lat:b3`, [20, 20, 5], [0, 1, 0], 400),
  planeFace(featureId, `${featureId}/lat:b4`, [0, 10, 5], [-1, 0, 0], 200),
];

/** The plain sentence a refused feature shows. */
function messageOf(run: RegenResult, id: string): string {
  const state = run.features.get(id) as { message?: unknown } | undefined;
  return typeof state?.message === 'string' ? state.message : '';
}

function bodyOf(run: RegenResult, id: string) {
  const b = run.bodies.get(id);
  if (!b) throw new Error(`no body ${id}; features: ${JSON.stringify([...run.features.entries()])}`);
  return b;
}

const volumeOfBody = (run: RegenResult, id: string): number => volumeOf(kernel, bodyOf(run, id).token);
const areaOfBody = (run: RegenResult, id: string): number => kernel.session.properties(bodyOf(run, id).token).area;

function close(actual: number, expected: number, tol = 1e-3): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

const boxDoc = (...extra: Feature[]): ModelDocument => docOf([sketchOf('bx', 'b', BOX, true), extrudeOf('f2', 'bx', 4, '10 mm'), ...extra]);

// --- Thicken -----------------------------------------------------------------------------------------------------------------------

function thickenOf(over: Partial<ThickenFeature> & Pick<ThickenFeature, 'id' | 'faces'>): ThickenFeature {
  return { name: over.id, kind: 'thicken', suppressed: false, target: 'f2', thickness: { expr: '2 mm' }, direction: 'outward', ...over };
}

describe('P8-02 thicken: a solid face moves, and the volume changes by the wall it makes', () => {
  it('the box top thickened outward by 2 mm gains 2 x 40 x 20 = 1600 mm^3: 9600 mm^3', async () => {
    const run = await regenerate(boxDoc(thickenOf({ id: 't1', faces: [topOf('f2')] })));
    expect(run.features.get('t1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 9600);
  });

  it('the box top thickened inward by 2 mm loses the same 1600 mm^3: 6400 mm^3', async () => {
    const run = await regenerate(boxDoc(thickenOf({ id: 't1', faces: [topOf('f2')], direction: 'inward' })));
    expect(run.features.get('t1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 6400);
  });

  it('on an L, the 3 mm wall of the tower side adds 3 x its 20 mm face: 6000 + 60 x 10 = 6600 mm^3', async () => {
    // The tower's left face is x = 0 from y 0 to 20 (20 mm tall in the section) and the L is 10 mm deep: 3 mm x 20 x 10 = 600.
    const doc = docOf([sketchOf('lx', 'l', L, true), extrudeOf('f2', 'lx', 6, '10 mm'), thickenOf({ id: 't1', faces: [planeFace('f2', 'f2/lat:l6', [0, 10, 5], [-1, 0, 0], 200)], thickness: { expr: '3 mm' } })]);
    const run = await regenerate(doc);
    expect(run.features.get('t1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 6600);
  });

  it('thicken the box top, then draft its walls in the same document: the walls keep their names, and the draft passes', async () => {
    // After the thicken the box is 40 x 20 x 12 (the top moved up 2 mm). The walls are the same faces, so their keys still name them.
    const run = await regenerate(boxDoc(thickenOf({ id: 't1', faces: [topOf('f2')] }), draftOf({ id: 'd1', faces: wallsOfBox('f2') })));
    expect(run.features.get('t1')).toEqual({ state: 'ok' });
    expect(run.features.get('d1')).toEqual({ state: 'ok' });
    const t = Math.tan((5 * Math.PI) / 180);
    const area = (z: number) => (40 - 2 * z * t) * (20 - 2 * z * t);
    // Simpson's rule over the 12 mm height: V = h/6 (A(0) + 4 A(h/2) + A(h)), exact for the quadratic section.
    close(volumeOfBody(run, 'f2'), (12 / 6) * (area(0) + 4 * area(6) + area(12)), 1e-3);
  });

  it('a zero thickness is refused in words that name the input', async () => {
    const run = await regenerate(boxDoc(thickenOf({ id: 't1', faces: [topOf('f2')], thickness: { expr: '0 mm' } })));
    expect(run.features.get('t1')).toMatchObject({ state: 'error' });
    expect(messageOf(run, 't1')).toContain('thickness');
  });

  it('thickened inward past the box (12 mm of a 10 mm tall box) is refused, and names the feature', async () => {
    const run = await regenerate(boxDoc(thickenOf({ id: 't1', faces: [topOf('f2')], direction: 'inward', thickness: { expr: '12 mm' } })));
    // The kernel's refusal keeps its code (KERNEL_FAILED, with the kernel's own code) and names the feature and the cause in words.
    expect(run.features.get('t1')).toMatchObject({ state: 'error', code: 'KERNEL_FAILED', kernelCode: 'FAILED_OPERATION' });
    expect(messageOf(run, 't1')).toContain('The thicken "t1": The faces could not be thickened by this amount');
  });
});

// --- Draft -------------------------------------------------------------------------------------------------------------------------

function draftOf(over: Partial<DraftFeature> & Pick<DraftFeature, 'id' | 'faces'>): DraftFeature {
  return {
    name: over.id,
    kind: 'draft',
    suppressed: false,
    target: 'f2',
    pull: { kind: 'originAxis', axis: 'Z' },
    neutral: { kind: 'origin', plane: 'XY' },
    angle: { expr: '5 deg' },
    ...over,
  };
}

describe('P8-02 draft: the walls tilt about the pull, and the volume follows the tilt', () => {
  it('the box walls drafted 5 degrees, pulled up Z with the neutral plane at the bottom: 7485.27 mm^3 (Simpson rule)', async () => {
    const run = await regenerate(boxDoc(draftOf({ id: 'd1', faces: wallsOfBox('f2') })));
    expect(run.features.get('d1')).toEqual({ state: 'ok' });
    // The section at height z is (40 - 2 z t)(20 - 2 z t), a quadratic, so Simpson's rule over 0..10 is exact.
    const t = Math.tan((5 * Math.PI) / 180);
    const area = (z: number) => (40 - 2 * z * t) * (20 - 2 * z * t);
    close(volumeOfBody(run, 'f2'), (10 / 6) * (area(0) + 4 * area(5) + area(10)), 1e-3);
    close(volumeOfBody(run, 'f2'), 7485.27, 0.01);
  });

  it('one wall of an L drafted alone removes a 174.98 mm^3 wedge: 6000 - 174.98 = 5825.02 mm^3', async () => {
    // The bottom wall (40 mm long, 10 mm tall) leans in by 10 tan 5 deg at the top: a wedge of 1/2 x 10 x 0.8749 x 40 = 174.98 mm^3 goes.
    const doc = docOf([
      sketchOf('lx', 'l', L, true),
      extrudeOf('f2', 'lx', 6, '10 mm'),
      draftOf({ id: 'd1', faces: [planeFace('f2', 'f2/lat:l1', [20, 0, 5], [0, -1, 0], 400)] }),
    ]);
    const run = await regenerate(doc);
    expect(run.features.get('d1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 6000 - 174.98, 0.05);
  });

  it('a top face across the pull is refused in words that name the draft and the cause', async () => {
    const run = await regenerate(boxDoc(draftOf({ id: 'd1', faces: [topOf('f2')] })));
    expect(run.features.get('d1')).toMatchObject({ state: 'error', code: 'DRAFT_ACROSS_PULL' });
    expect(messageOf(run, 'd1')).toContain('draft "d1"');
  });

  it('a 90 degree draft is refused: the angle must be below 90 degrees', async () => {
    const run = await regenerate(boxDoc(draftOf({ id: 'd1', faces: wallsOfBox('f2'), angle: { expr: '90 deg' } })));
    expect(run.features.get('d1')).toMatchObject({ state: 'error', code: 'DRAFT_ANGLE' });
  });

  it('a zero angle is refused: a draft needs a tilt above zero', async () => {
    const run = await regenerate(boxDoc(draftOf({ id: 'd1', faces: wallsOfBox('f2'), angle: { expr: '0 deg' } })));
    expect(run.features.get('d1')).toMatchObject({ state: 'error' });
  });
});

// --- Rib ---------------------------------------------------------------------------------------------------------------------------

/** A rib sketch on the XY plane: a 20 mm line along the box's back side at y = 20, from x = 10 to x = 30 (sketch "rs", line "r1"). */
const RIB_LINE: [number, number][] = [
  [10, 20],
  [30, 20],
];

function ribOf(over: Partial<RibFeature> & Pick<RibFeature, 'id'>): RibFeature {
  return {
    name: over.id,
    kind: 'rib',
    suppressed: false,
    target: 'f2',
    sketchId: 'rs',
    curves: ['r1'],
    thickness: { expr: '2 mm' },
    placement: 'oneSide',
    depth: { expr: '5 mm' },
    flip: false,
    ...over,
  };
}

/** The rib sketch's single line, "r1": the open chain from the sketch's point 0 to point 1. */
const ribSketch = (): SketchFeature => sketchOf('rs', 'r', RIB_LINE, false);

describe('P8-02 rib: a wall of thickness x length x depth, joined to the body', () => {
  it('a one side rib of 2 mm, 20 mm long and 5 mm deep on the box back face adds 2 x 20 x 5 = 200 mm^3: 8200 mm^3', async () => {
    const run = await regenerate(boxDoc(ribSketch(), ribOf({ id: 'r1' })));
    expect(run.features.get('r1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 8200);
    // The rib lies outside the box, on its +Y side: the bounds reach y = 22.
    expect(bodyOf(run, 'f2').bounds.max[1]).toBeCloseTo(22, 6);
  });

  it('a centred rib of 2 mm straddles the back face: it adds 1 mm of its 2 mm outside, 20 x 1 x 5 = 100 mm^3 to 8100 mm^3', async () => {
    const run = await regenerate(boxDoc(ribSketch(), ribOf({ id: 'r1', placement: 'centred' })));
    expect(run.features.get('r1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 8100);
    expect(bodyOf(run, 'f2').bounds.max[1]).toBeCloseTo(21, 6);
  });

  it('a centred rib, flipped, is made below the sketch: its bounds reach z = -5, and it adds 200 mm^3 under the box', async () => {
    // Flipped, the 5 mm depth runs down from the plane, under the box, and the 2 mm straddle is at y 19..21 (touching the box's bottom).
    const run = await regenerate(boxDoc(ribSketch(), ribOf({ id: 'r1', placement: 'centred', flip: true })));
    expect(run.features.get('r1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 8200);
    expect(bodyOf(run, 'f2').bounds.min[2]).toBeCloseTo(-5, 6);
  });

  it('a one side rib, flipped, lies beyond the box edge and touches it only along an edge: RIB_EDGE names the rib', async () => {
    // The rib is below the plane at y 20..22, so it meets the box along the edge y = 20, z = 0 only: there is nothing to join.
    const run = await regenerate(boxDoc(ribSketch(), ribOf({ id: 'r1', flip: true })));
    expect(run.features.get('r1')).toMatchObject({ state: 'error', code: 'RIB_EDGE' });
    expect(messageOf(run, 'r1')).toContain('rib "r1"');
  });

  it('an other side rib lies inside the box, so the box keeps its 8000 mm^3 and its Y bound stays at 20', async () => {
    // The other side of the 20 mm line is y 18..20, which is inside the box (x 10..30, z 0..5), so the union is the box itself.
    const run = await regenerate(boxDoc(ribSketch(), ribOf({ id: 'r1', placement: 'otherSide' })));
    expect(run.features.get('r1')).toEqual({ state: 'ok' });
    close(volumeOfBody(run, 'f2'), 8000);
    expect(bodyOf(run, 'f2').bounds.max[1]).toBeCloseTo(20, 6);
  });

  it('a rib that does not reach the body is refused: RIB_APART names the rib and says to move the sketch', async () => {
    const far = sketchOf('rs', 'r', [
      [10, 100],
      [30, 100],
    ], false);
    const run = await regenerate(boxDoc(far, ribOf({ id: 'r1' })));
    expect(run.features.get('r1')).toMatchObject({ state: 'error', code: 'RIB_APART' });
    expect(messageOf(run, 'r1')).toContain('rib "r1"');
  });

  it('a closed loop is refused as a rib: a rib needs an open chain (CHAIN_CLOSED)', async () => {
    const loop = sketchOf('rs', 'r', BOX, true);
    const run = await regenerate(boxDoc(loop, ribOf({ id: 'r1', curves: ['r1', 'r2', 'r3', 'r4'] })));
    expect(run.features.get('r1')).toMatchObject({ state: 'error', code: 'CHAIN_CLOSED' });
  });

  it('a zero-length curve is refused in words (PATH_DEGENERATE)', async () => {
    const zero = sketchOf('rs', 'r', [
      [10, 20],
      [10, 20],
    ], false);
    const run = await regenerate(boxDoc(zero, ribOf({ id: 'r1' })));
    expect(run.features.get('r1')).toMatchObject({ state: 'error', code: 'PATH_DEGENERATE' });
  });
});

// --- Surface -----------------------------------------------------------------------------------------------------------------------

function surfaceOf(over: Partial<SurfaceFeature> & Pick<SurfaceFeature, 'id' | 'curves'>): SurfaceFeature {
  return { name: over.id, kind: 'surface', suppressed: false, sketchId: 'ss', depth: { expr: '10 mm' }, flip: false, ...over };
}

describe('P8-02 surface: a sheet with area and no volume', () => {
  it('an open L chain (40 + 20 long) swept 10 mm gives a sheet of 60 x 10 = 600 mm^2 with 2 faces and no volume', async () => {
    const chain = sketchOf('ss', 'o', [
      [0, 0],
      [40, 0],
      [40, 20],
    ], false);
    const run = await regenerate(docOf([chain, surfaceOf({ id: 'sf', curves: ['o1', 'o2'] })]));
    expect(run.features.get('sf')).toEqual({ state: 'ok' });
    const body = bodyOf(run, 'sf');
    close(areaOfBody(run, 'sf'), 600);
    expect(body.solids).toBe(0);
    expect(kernel.session.properties(body.token).faces).toBe(2);
  });

  it('a closed square chain swept 10 mm is a tube of 4 faces with area 2 x 60 x 10 = 1200 mm^2 and no caps', async () => {
    const run = await regenerate(docOf([sketchOf('ss', 'c', BOX, true), surfaceOf({ id: 'sf', curves: ['c1', 'c2', 'c3', 'c4'] })]));
    expect(run.features.get('sf')).toEqual({ state: 'ok' });
    const body = bodyOf(run, 'sf');
    close(areaOfBody(run, 'sf'), 40 * 10 * 2 + 20 * 10 * 2);
    expect(kernel.session.properties(body.token).faces).toBe(4);
    expect(body.solids).toBe(0);
  });

  it('a closed L outline swept 10 mm is a tube of 6 faces with area 1200 mm^2', async () => {
    // The L's 6 sides swept 10 mm: the outline is 40 + 10 + 20 + 10 + 20 + 20 = 120 mm long, so the walls are 120 x 10 = 1200 mm^2.
    const run = await regenerate(docOf([sketchOf('ss', 'l', L, true), surfaceOf({ id: 'sf', curves: ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'] })]));
    expect(run.features.get('sf')).toEqual({ state: 'ok' });
    close(areaOfBody(run, 'sf'), 1200);
  });

  it('a zero-length curve in a surface is refused in words (PATH_DEGENERATE)', async () => {
    const zero = sketchOf('ss', 'o', [
      [0, 0],
      [0, 0],
    ], false);
    const run = await regenerate(docOf([zero, surfaceOf({ id: 'sf', curves: ['o1'] })]));
    expect(run.features.get('sf')).toMatchObject({ state: 'error', code: 'PATH_DEGENERATE' });
  });
});

// --- Repeat regeneration, and the save and load ------------------------------------------------------------------------------------

/** One document per kind, each on the box (or the open chain for a surface): the feature under test is the only step on the body. */
const ONE_PER_KIND: Array<[string, () => ModelDocument]> = [
  ['thicken', () => boxDoc(thickenOf({ id: 't1', faces: [topOf('f2')] }))],
  ['draft', () => boxDoc(draftOf({ id: 'd1', faces: wallsOfBox('f2') }))],
  ['rib', () => boxDoc(ribSketch(), ribOf({ id: 'r1' }))],
  [
    'surface',
    () =>
      docOf([
        sketchOf('ss', 'o', [
          [0, 0],
          [40, 0],
          [40, 20],
        ], false),
        surfaceOf({ id: 'sf', curves: ['o1', 'o2'] }),
      ]),
  ],
];

describe('P8-02 repeat regeneration: the kernel holds no more handles after each run', () => {
  it.each(ONE_PER_KIND)('regenerating a %s five times leaves the live handle count where it started', async (_kind, make) => {
    const doc = make();
    const before = kernel.session.stats();
    for (let i = 0; i < 5; i++) {
      const regen = new Regenerator({ kernel, solver: new FakeSolver() });
      const run = await regen.regenerate(doc, { generation: 1 });
      expect([...run.current.features.values()].every((f) => f.state === 'ok')).toBe(true);
      await regen.dispose();
    }
    expect(kernel.session.stats()).toEqual({ tokens: before.tokens, liveHandles: before.liveHandles });
  });
});

describe('P8-02 save and load: each kind survives a save and a load and regenerates to the same geometry', () => {
  it.each(ONE_PER_KIND)('a document with a %s saves, loads and regenerates to the same volume or area', async (_kind, make) => {
    const doc = make();
    const first = await regenerate(doc);
    const back = parseProject(serializeProject(doc, '2026-12-18T00:00:00.000Z')).document;
    expect(modelMeaning(back)).toEqual(modelMeaning(doc));
    const second = await regenerate(back);
    expect([...second.features.values()].every((f) => f.state === 'ok')).toBe(true);
    for (const id of second.bodies.keys()) {
      const v = kernel.session.properties(bodyOf(second, id).token);
      const w = kernel.session.properties(bodyOf(first, id).token);
      close(v.volume, w.volume, 1e-6);
      close(v.area, w.area, 1e-6);
    }
  });
});
