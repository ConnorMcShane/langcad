// P7-06: a helix that starts on a circular edge of a body (a bolt shaft), regenerated on the real kernel against hand values.
// The shaft is a circle of radius 4 on XY, extruded 30 mm (a new body). Its top circle is the edge `shaft/cap:top&shaft/lat:r`,
// centred at (0, 0, 30). A helix that starts there has the circle's centre and radius and runs about its axis (Z): from
// (4, 0, 30) it rises 6 mm a turn for three turns. A circle of radius 1 at that start, swept along it.
//
// The volume of a sweep is the profile's area times the length its normal plane cuts out, so a profile that is not normal to
// the path gives less than pi r^2 L. The profile here is on XZ, whose normal is Y: at the start the helix tangent is tilted
// from Y by the lead angle a (tan a = 6 / (2 pi 4)), so the volume is pi r^2 L cos a = pi r^2 * turns * 2 pi R = 24 pi^2.
// A profile normal to the helix would give pi r^2 L; the difference is the cosine, not a kernel error.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { emptyDocument, type ExtrudeFeature, type Feature, type HelixFeature, type ModelDocument, type SketchEntity, type SketchFeature, type SweepFeature, type TopoRef } from '../src/index';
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

function docOf(features: Feature[]): ModelDocument {
  return { ...emptyDocument('doc-p7-06h', 'P7-06 helix on an edge'), features };
}

async function regenerate(doc: ModelDocument): Promise<RegenResult> {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return (await regen.regenerate(doc, { generation: 1 })).current;
}

function sketch(id: string, plane: SketchFeature['plane'], entities: SketchEntity[]): SketchFeature {
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities, constraints: [] };
}

function circleEntity(id: string, cx: number, cy: number, r: number): SketchEntity[] {
  return [
    { id: `${id}c`, kind: 'point', x: cx, y: cy },
    { id, kind: 'circle', center: `${id}c`, radius: r },
  ];
}

/** A bolt shaft: a circle of radius 4 on XY, extruded 30 mm into a new body. */
function shaft(): Feature[] {
  const extrude: ExtrudeFeature = {
    id: 'shaft',
    name: 'Shaft',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 'shaft-pro', outer: ['sr'], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '30 mm' } },
    operation: 'newBody',
  };
  return [sketch('shaft-pro', { kind: 'origin', plane: 'XY' }, circleEntity('sr', 0, 0, 4)), extrude];
}

/** The top circle of the shaft, as the picker stores it: the cap at the top and the lateral face of its circle. */
const TOP_CIRCLE: TopoRef = { featureId: 'shaft', type: 'edge', key: 'shaft/cap:top&shaft/lat:r', fingerprint: { type: 'edge', geom: 'circle', length: 25.132741228718345, centroid: [-4, 0, 30], axis: [0, 0, 1], radius: 4, location: [0, 0, 30] } as TopoRef['fingerprint'], cardinality: 'one' };

function helixOnEdge(over: Partial<HelixFeature> = {}): HelixFeature {
  return {
    id: 'hel',
    name: 'Spring coil',
    kind: 'helix',
    suppressed: false,
    start: { kind: 'circularEdge', edge: TOP_CIRCLE },
    pitch: { expr: '6 mm' },
    size: { kind: 'turns', turns: { expr: '3' } },
    hand: 'right',
    ...over,
  };
}

/** A circle of radius 1 on XZ at the helix start (4, 0, 30). The XZ plane maps local (x, y) to model (X, Z). */
function wire(): Feature[] {
  return [sketch('wire-pro', { kind: 'origin', plane: 'XZ' }, circleEntity('wr', 4, 30, 1))];
}

function springOver(id: string): SweepFeature {
  return {
    id,
    name: 'Spring',
    kind: 'sweep',
    suppressed: false,
    profiles: [{ sketchId: 'wire-pro', outer: ['wr'], holes: [] }],
    path: { kind: 'helix', featureId: 'hel' },
    corner: 'mitre',
    orientation: 'follow',
    operation: 'newBody',
  };
}

/** pi * 1^2 * (3 turns of 2 pi * 4 mm) = 24 pi^2: the swept volume with the profile on XZ (see the note above). */
const SPRING_VOLUME = 24 * Math.PI * Math.PI;

describe('P7-06 helix that starts on a circular edge', () => {
  it('the helix takes the circle centre (0, 0, 30) and radius 4 from the edge, and is published for the view', async () => {
    const run = await regenerate(docOf([...shaft(), helixOnEdge()]));
    expect(run.features.get('hel')).toEqual({ state: 'ok' });
    const curve = run.helices.get('hel');
    expect(curve).toEqual({ origin: [0, 0, 30], axis: [0, 0, 1], pitch: 6, turns: 3, radius: 4, hand: 'right' });
  });

  it('a spring swept along it has pi r^2 times the helix length, and rises from z = 29 to z = 49', async () => {
    const run = await regenerate(docOf([...shaft(), helixOnEdge(), ...wire(), springOver('spr')]));
    expect(run.features.get('spr')).toEqual({ state: 'ok' });
    const body = run.bodies.get('spr')!;
    expect(body.solids).toBe(1);
    expect(volumeOf(kernel, body.token)).toBeCloseTo(SPRING_VOLUME, 1);
    expect(body.bounds.min[2]).toBeCloseTo(29, 1);
    expect(body.bounds.max[2]).toBeCloseTo(49, 1);
  });

  it('a helix on an edge that is not in the body any more is refused in words, naming the helix', async () => {
    // A circle of radius 40 at z = 300 is in no body here: neither its key nor its fingerprint matches an edge of the shaft.
    const gone: TopoRef = { featureId: 'shaft', type: 'edge', key: 'shaft/cap:top&shaft/lat:gone', fingerprint: { type: 'edge', geom: 'circle', length: 251.3, centroid: [-40, 0, 300], axis: [0, 0, 1], radius: 40, location: [0, 0, 300] } as TopoRef['fingerprint'], cardinality: 'one' };
    const run = await regenerate(docOf([...shaft(), helixOnEdge({ start: { kind: 'circularEdge', edge: gone } })]));
    const st = run.features.get('hel');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/helix "Spring coil": the circular edge it starts on is not in the model any more/);
  });

  it('a helix on a straight edge is refused in words: it is not a circle', async () => {
    const line: TopoRef = { featureId: 'shaft', type: 'edge', key: 'shaft/unkeyed:edge0', fingerprint: { type: 'edge', geom: 'line', length: 30, centroid: [4, 0, 15], axis: [0, 0, 1], location: [4, 0, 0] } as TopoRef['fingerprint'], cardinality: 'one' };
    const run = await regenerate(docOf([...shaft(), helixOnEdge({ start: { kind: 'circularEdge', edge: line } })]));
    const st = run.features.get('hel');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/the edge it starts on is not a circle/);
  });
});

describe('P7-06 helix on an edge: the kernel is freed by every regeneration', () => {
  it('regenerating the helix and the spring five times leaves the live tokens where they started', async () => {
    const doc = docOf([...shaft(), helixOnEdge(), ...wire(), springOver('spr')]);
    const once = async (): Promise<RegenResult> => {
      const regen = new Regenerator({ kernel, solver: new FakeSolver() });
      const run = (await regen.regenerate(doc, { generation: 1 })).current;
      await regen.dispose();
      return run;
    };
    const first = await once();
    expect(first.features.get('spr')).toEqual({ state: 'ok' });
    const base = kernel.liveTokens();
    for (let i = 0; i < 5; i++) await once();
    expect(kernel.liveTokens()).toBe(base);
  }, 120_000);
});
