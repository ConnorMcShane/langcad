// P7-06: a sweep along the edges of a body, regenerated on the real kernel against hand values. The block is 40 x 30 x 20 mm
// (X, Y, Z), from the origin. A round bead of radius 2 starts on the top corner (0, 0, 20), in the YZ plane, and follows the
// top edges; its volume is pi r^2 times the centre-line length (mitred corners, no overlap with itself). A bead that joins or
// cuts the block shares a quarter-disc of each straight leg with it: 40 pi for a 40 mm leg. Test-only: the kernel is reached
// through tests/support/real-kernel.ts.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { modelMeaning } from '../src/testing/same-model';
import { emptyDocument, parseProject, serializeProject, topoRefTo, type ModelDocument, type SketchEntity, type SketchFeature, type SweepFeature, type FilletFeature, type ExtrudeFeature, type TopoRef, type Feature } from '../src/index';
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

/** A document with the given features only, so every body is the feature's own. */
function docOf(features: Feature[]): ModelDocument {
  return { ...emptyDocument('doc-p7-06', 'P7-06'), features };
}

async function regenerate(doc: ModelDocument): Promise<RegenResult> {
  const run = await newRegen().regenerate(doc, { generation: 1 });
  return run.current;
}

function bodyVolume(run: RegenResult, id: string): number {
  const b = run.bodies.get(id);
  if (!b) throw new Error(`no body ${id}`);
  return volumeOf(kernel, b.token);
}

function sketch(id: string, plane: SketchFeature['plane'], entities: SketchEntity[]): SketchFeature {
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities, constraints: [] };
}

/** A closed rectangle of w by h, centred on (cx, cy) on the sketch's plane. Lines are `<prefix>1..4`, bottom, right, top, left. */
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

/** A circle of radius r centred at (cx, cy) on the sketch's plane. */
function circleEntity(id: string, cx: number, cy: number, r: number): SketchEntity[] {
  return [
    { id: `${id}c`, kind: 'point', x: cx, y: cy },
    { id, kind: 'circle', center: `${id}c`, radius: r },
  ];
}

/** The block: a 40 x 30 rectangle on the XY plane (or w by 30), extruded 20 mm up as a new body named `blk`. */
function blockFeatures(w = 40): Feature[] {
  const base = sketch('sb', { kind: 'origin', plane: 'XY' }, rectangle('b', w / 2, 15, w, 30));
  const extrude: ExtrudeFeature = {
    id: 'blk',
    name: 'Block',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 'sb', outer: ['b1', 'b2', 'b3', 'b4'], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '20 mm' } },
    operation: 'newBody',
  };
  return [base, extrude];
}

/** A bead profile: a circle of radius r centred on the path start (0, 0, 20), on the YZ plane (local x is Y, y is Z). */
function beadSketch(radius: number, centreY = 0, centreZ = 20): SketchFeature {
  return sketch('pro', { kind: 'origin', plane: 'YZ' }, circleEntity('pc', centreY, centreZ, radius));
}

function edgeSweep(over: Partial<SweepFeature> & Pick<SweepFeature, 'id' | 'path'>): SweepFeature {
  return {
    name: over.id,
    kind: 'sweep',
    suppressed: false,
    profiles: [{ sketchId: 'pro', outer: ['pc'], holes: [] }],
    corner: 'mitre',
    orientation: 'follow',
    operation: 'newBody',
    ...over,
  };
}

/** The topology reference of the edge of `bodyId` whose centre of mass is at `at` (the fingerprint's centroid), on `run`. */
function edgeRef(run: RegenResult, bodyId: string, at: [number, number, number]): TopoRef {
  const body = run.bodies.get(bodyId);
  if (!body) throw new Error(`no body ${bodyId}`);
  const hits = body.tracked.items
    .filter((i) => i.kind === 'edge')
    .map((i) => ({ i, d: Math.hypot(i.fingerprint.centroid[0] - at[0], i.fingerprint.centroid[1] - at[1], i.fingerprint.centroid[2] - at[2]) }))
    .sort((a, b) => a.d - b.d);
  const best = hits[0];
  if (!best || best.d > 1e-3) throw new Error(`no edge of ${bodyId} at ${at.join(', ')} (nearest ${best?.d})`);
  const ref = topoRefTo(body.tracked, 'edge', best.i.index);
  if (!ref) throw new Error('no reference');
  return ref;
}

const FRONT_TOP: [number, number, number] = [20, 0, 20];
const RIGHT_TOP: [number, number, number] = [40, 15, 20];
const BACK_TOP: [number, number, number] = [20, 30, 20];
const LEFT_TOP: [number, number, number] = [0, 15, 20];

/** The block's run, for the references: a document with the block only. */
async function blockRun(w = 40): Promise<RegenResult> {
  return regenerate(docOf([...blockFeatures(w)]));
}

function sweepStateOf(run: RegenResult, id: string) {
  return run.features.get(id);
}

describe('P7-06 edge sweep: beads on the block top', () => {
  it('a round bead along three top edges (open chain, mitred) has pi r^2 times the centre-line length, and its bounds', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP), edgeRef(block, 'blk', BACK_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]));
    expect(sweepStateOf(run, 'sw')).toEqual({ state: 'ok' });
    expect(bodyVolume(run, 'sw')).toBeCloseTo(Math.PI * 4 * 110, 0);
    const b = run.bodies.get('sw')!;
    expect(b.solids).toBe(1);
    // The mitred joint at (40, 0) bulges past the end face by the bead radius; the start cap is on the plane x = 0.
    expect(b.bounds.min[0]).toBeCloseTo(0, 4);
    expect(b.bounds.max[0]).toBeCloseTo(42, 4);
    expect(b.bounds.min[1]).toBeCloseTo(-2, 4);
    expect(b.bounds.max[1]).toBeCloseTo(32, 4);
    expect(b.bounds.min[2]).toBeCloseTo(18, 4);
    expect(b.bounds.max[2]).toBeCloseTo(22, 4);
  });

  it('the new faces are named by the edges they sweep, so the names are stable', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP), edgeRef(block, 'blk', BACK_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]));
    const keys = run.bodies.get('sw')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    for (const c of ['c0', 'c1', 'c2']) expect(keys.some((k) => k.includes(`/${c}`))).toBe(true);
    expect(keys.some((k) => k.includes('cap:start'))).toBe(true);
    expect(keys.some((k) => k.includes('cap:end'))).toBe(true);
  });

  it('a closed loop round the whole top rim has pi r^2 times the loop length: 2 (40 + 30) = 140 mm', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP), edgeRef(block, 'blk', BACK_TOP), edgeRef(block, 'blk', LEFT_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]));
    expect(sweepStateOf(run, 'sw')).toEqual({ state: 'ok' });
    expect(bodyVolume(run, 'sw')).toBeCloseTo(Math.PI * 4 * 140, 0);
    expect(run.bodies.get('sw')!.solids).toBe(1);
  });

  it('a groove cut along the front top edge takes the quarter disc of each cut section out of the block: 24000 - 40 pi', async () => {
    const block = await blockRun();
    const front = [edgeRef(block, 'blk', FRONT_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', operation: 'cut', target: 'blk', path: { kind: 'edges', edges: front } })]));
    expect(sweepStateOf(run, 'sw')).toEqual({ state: 'ok' });
    expect(bodyVolume(run, 'blk')).toBeCloseTo(40 * 30 * 20 - 40 * Math.PI, 0);
  });

  it('a bead joined to the block along one top edge adds three quarters of its volume: 24000 + 120 pi', async () => {
    const block = await blockRun();
    const front = [edgeRef(block, 'blk', FRONT_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', operation: 'join', target: 'blk', path: { kind: 'edges', edges: front } })]));
    expect(sweepStateOf(run, 'sw')).toEqual({ state: 'ok' });
    expect(bodyVolume(run, 'blk')).toBeCloseTo(40 * 30 * 20 + 120 * Math.PI, 0);
  });

  it('a new body from the rim keeps the block as it was', async () => {
    const block = await blockRun();
    const front = [edgeRef(block, 'blk', FRONT_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: front } })]));
    expect(bodyVolume(run, 'blk')).toBeCloseTo(24000, 0);
    expect(bodyVolume(run, 'sw')).toBeCloseTo(Math.PI * 4 * 40, 0);
  });
});

describe('P7-06 edge sweep: references follow the model', () => {
  it('a changed block size (60 instead of 40) makes the path follow: the bead is 60 + 30 + 60 long', async () => {
    const block = await blockRun(40);
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP), edgeRef(block, 'blk', BACK_TOP)];
    // The same references, on a block 20 mm wider: the front edge is 60 long now, the right edge is still at x = 60.
    const wider = await regenerate(docOf([...blockFeatures(60), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]));
    expect(sweepStateOf(wider, 'sw')).toEqual({ state: 'ok' });
    expect(bodyVolume(wider, 'sw')).toBeCloseTo(Math.PI * 4 * 150, 0);
  });

  it('a path whose edge an earlier fillet removed is refused in words, naming the sweep', async () => {
    const block = await blockRun();
    const front = edgeRef(block, 'blk', FRONT_TOP);
    // A fillet on the front top edge itself removes it: its two faces are no longer adjacent along it.
    const fillet: FilletFeature = { id: 'fil', name: 'Fillet 1', kind: 'fillet', suppressed: false, target: 'blk', edges: [front], radius: { expr: '3 mm' } };
    const run = await regenerate(docOf([...blockFeatures(), fillet, beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: [front] } })]));
    const st = sweepStateOf(run, 'sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/sweep "sw": an edge of its path is not in the body any more/);
  });

  it('the path survives a save and a reload unchanged, as the stored format of an edge path', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP)];
    const doc = docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]);
    const reloaded = parseProject(serializeProject(doc, '2026-01-02T00:00:00.000Z')).document;
    // The text names each edge by its two faces. The geometry hints of a pick are found again on the body when it is built.
    expect(modelMeaning(reloaded)).toEqual(modelMeaning(doc));
    const [before, run] = [await regenerate(doc), await regenerate(reloaded)];
    expect(sweepStateOf(run, 'sw')).toEqual({ state: 'ok' });
    const faces = (r: typeof run) => [...r.bodies.values()].flatMap((b) => b.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key)).sort();
    expect(faces(run)).toEqual(faces(before));
    expect(faces(run).length).toBeGreaterThan(6);
  });
});

describe('P7-06 edge sweep: refusals in words', () => {
  it('three edges that meet at one corner are refused in words, with the point', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP), edgeRef(block, 'blk', [40, 0, 10])];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]));
    const st = sweepStateOf(run, 'sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') {
      expect(st.message).toMatch(/sweep "sw": The edges do not form one chain|do not form one chain/);
      expect(st.likelyCause).toMatch(/Three or more edges meet at \(40\.000, 0\.000, 20\.000\)/);
    }
  });

  it('a profile in the middle of an open chain is refused: the profile must sit on an end of the path', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2, 20, 20), edgeSweep({ id: 'sw', path: { kind: 'edges', edges: path } })]));
    const st = sweepStateOf(run, 'sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/does not sit where the path starts/);
  });

  it('a round profile with round corners is refused in words: the round corner of a circle is built on sketch paths only', async () => {
    const block = await blockRun();
    const path = [edgeRef(block, 'blk', FRONT_TOP), edgeRef(block, 'blk', RIGHT_TOP)];
    const run = await regenerate(docOf([...blockFeatures(), beadSketch(2), edgeSweep({ id: 'sw', corner: 'round', path: { kind: 'edges', edges: path } })]));
    const st = sweepStateOf(run, 'sw');
    expect(st?.state).toBe('error');
    if (st?.state === 'error') expect(st.message).toMatch(/round profile with round corners cannot follow body edges yet/);
  });
});
