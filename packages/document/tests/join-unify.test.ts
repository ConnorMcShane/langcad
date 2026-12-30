// A join merges the faces that lie in one plane (P5-02c), on the real kernel. Hand values: the block is 40 x 20 x 10 (x -20..20,
// y -10..10, z 0..10); the tool is 20 x 20 x 10 at x 20..40, touching it along x = 20. Joined: 8000 + 4000 = 12000 mm3, and
// the top face is 800 + 400 = 1200 mm2. Unjoined the outline shows: 10 faces. Joined and unified: 6 faces.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { topoRefTo } from '../src/provenance/provenance';
import type { BooleanFeature, ExtrudeFeature, Feature, FilletFeature, HoleFeature, ModelDocument, PatternFeature, PlaneRef } from '@cad/language';
import { sketchOnFace, type FaceSketchOffer } from '../src/regen/face-plane';
import type { GeometryKernel, KernelOp } from '../src/contracts/kernel';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, circleSketch, pointSketch, rectangleFrom } from './support/mechanical-docs';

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

/** A kernel as the regenerator sees it. `oldJoins` turns each join's unify off: the file as an older version wrote it. */
function kernelFor(oldJoins: boolean, oldCuts = false): GeometryKernel {
  return new Proxy(kernel, {
    get(target, p) {
      if (p === 'run') {
        return (op: KernelOp, inputs: Parameters<GeometryKernel['run']>[1], options: Parameters<GeometryKernel['run']>[2]) =>
          target.run(op.op === 'boolean' && (op.kind === 'fuse' ? oldJoins : oldCuts) ? { ...op, unify: false } : op, inputs, options);
      }
      const v = Reflect.get(target, p);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as unknown as GeometryKernel;
}

function newRegen(oldJoins = false, oldCuts = false): Regenerator {
  const regen = new Regenerator({ kernel: kernelFor(oldJoins, oldCuts), solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

/** A body from a rectangle on the XY plane, extruded `height` up, as a new body with the given id. */
function bodyFrom(id: string, x0: string, y0: string, w: string, h: string, height: string): Feature[] {
  return [
    rectangleFrom(`s${id}`, XY, x0, y0, w, h),
    {
      id,
      name: `Body ${id}`,
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: `s${id}`, outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: height } },
      operation: 'newBody',
    },
  ];
}

/** The block `blk` and the touching tool `tool`, then the join `cmb` (target blk, tool tool). */
function joinDoc(extra: Feature[] = []): ModelDocument {
  const base = centredBlock(40, 20);
  const join: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op: 'union', target: 'blk', tools: ['tool'] };
  return { ...base, features: [...base.features, ...bodyFrom('tool', '20 mm', '-10 mm', '20 mm', '20 mm', '10 mm'), join, ...extra] };
}

/** The tracked faces and edges of a body in a run. */
function trackedOf(run: Awaited<ReturnType<Regenerator['regenerate']>>, id: string) {
  const b = run.current.bodies.get(id);
  if (!b) throw new Error(`no body ${id}`);
  return b.tracked;
}

/** The top face (plane z = 10) whose centroid is nearest x: the block's top is at x 0, the tool's at x 30. */
const topFaceAt = (items: ReturnType<typeof trackedOf>['items'], x: number) =>
  items
    .filter((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && Math.abs(i.fingerprint.centroid[2] - 10) < 1e-6)
    .sort((a, b) => Math.abs(a.fingerprint.centroid[0] - x) - Math.abs(b.fingerprint.centroid[0] - x))[0];

describe('a join of touching blocks merges the faces of one plane', () => {
  it('the joined body is one body of 12000 mm3 with 6 faces, and its top face is 1200 mm2', async () => {
    const run = await newRegen().regenerate(joinDoc(), { generation: 0 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(12000, 6);
    const items = trackedOf(run, 'blk').items;
    expect(items.filter((i) => i.kind === 'face')).toHaveLength(6);
    const top = items.find((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && Math.abs(i.fingerprint.centroid[2] - 10) < 1e-6);
    expect(top?.fingerprint.area ?? Number.NaN).toBeCloseTo(1200, 6);
  });

  it('a join made by an older version (unify off) has 10 faces and the same volume', async () => {
    const run = await newRegen(true).regenerate(joinDoc(), { generation: 0 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(12000, 6);
    expect(trackedOf(run, 'blk').items.filter((i) => i.kind === 'face')).toHaveLength(10);
  });

  it('a sketch on the block top and a sketch on the tool top, made before the join, stay on their faces after it', async () => {
    // The block and the tool as they are before the join: their top faces are where the sketches go.
    const beforeJoin = { ...joinDoc(), features: joinDoc().features.filter((f) => f.id !== 'cmb') };
    const pre = await newRegen().regenerate(beforeJoin, { generation: 0 });
    const blockTop = topFaceAt(trackedOf(pre, 'blk').items, 0)!;
    const toolTop = topFaceAt(trackedOf(pre, 'tool').items, 30)!;
    const onBlock = circleSketch('skb', { kind: 'face', target: 'blk', face: topoRefTo(trackedOf(pre, 'blk'), 'face', blockTop.index)! }, 5, 0, 2);
    const onTool = circleSketch('skt', { kind: 'face', target: 'tool', face: topoRefTo(trackedOf(pre, 'tool'), 'face', toolTop.index)! }, 30, 0, 2);
    const join = joinDoc().features.find((f) => f.id === 'cmb')!;
    const run = await newRegen().regenerate({ ...beforeJoin, features: [...beforeJoin.features, onBlock, onTool, join] }, { generation: 0 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(run.current.features.get('skb')).toEqual({ state: 'ok' });
    expect(run.current.features.get('skt')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(12000, 6);
  });

  it('an older file with a fillet on a joined body opens with the same volume, and the fillet is still found', async () => {
    // The file as the older version wrote it: the join kept apart, and a fillet on the tool's right top edge (x 40, z 10).
    const oldBase = await newRegen(true).regenerate(joinDoc(), { generation: 0 });
    const edge = trackedOf(oldBase, 'blk').items.find((i) => i.kind === 'edge' && i.fingerprint.geom === 'line' && Math.abs(i.fingerprint.centroid[0] - 40) < 1e-6 && Math.abs(i.fingerprint.centroid[2] - 10) < 1e-6)!;
    const fillet: FilletFeature = {
      id: 'fil',
      name: 'Fillet 1',
      kind: 'fillet',
      suppressed: false,
      target: 'blk',
      edges: [topoRefTo(trackedOf(oldBase, 'blk'), 'edge', edge.index)!],
      radius: { expr: '1 mm' },
    };
    const oldFile: ModelDocument = { ...joinDoc(), features: [...joinDoc().features, fillet] };
    const old = await newRegen(true).regenerate(oldFile, { generation: 1 });
    expect(old.current.features.get('fil')).toEqual({ state: 'ok' });
    const oldVolume = volumeOf(kernel, old.current.bodies.get('blk')!.token);

    // Opened by this version: the same saved document, joined with unify on.
    const opened = await newRegen().regenerate(oldFile, { generation: 2 });
    expect(opened.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(opened.current.features.get('fil')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, opened.current.bodies.get('blk')!.token)).toBeCloseTo(oldVolume, 6);
  });

  it('an older file with a sketch on each merged top face, a fillet and a hole on the joined body opens with the same volume and every reference attached', async () => {
    // The file as the older version wrote it (join kept apart). The sketches and the hole are on the faces the join now merges:
    // the block top (x 0) and the tool top (x 30). The fillet is on the tool's right top edge, as above.
    const oldBase = await newRegen(true).regenerate(joinDoc(), { generation: 0 });
    const blkItems = trackedOf(oldBase, 'blk').items;
    const blockTop = topFaceAt(blkItems, 0)!;
    const toolTop = topFaceAt(blkItems, 30)!;
    const edge = blkItems.find((i) => i.kind === 'edge' && i.fingerprint.geom === 'line' && Math.abs(i.fingerprint.centroid[0] - 40) < 1e-6 && Math.abs(i.fingerprint.centroid[2] - 10) < 1e-6)!;
    const blockFace = { kind: 'face' as const, target: 'blk', face: topoRefTo(trackedOf(oldBase, 'blk'), 'face', blockTop.index)! };
    const toolFace = { kind: 'face' as const, target: 'blk', face: topoRefTo(trackedOf(oldBase, 'blk'), 'face', toolTop.index)! };
    const fillet: FilletFeature = {
      id: 'fil', name: 'Fillet 1', kind: 'fillet', suppressed: false, target: 'blk',
      edges: [topoRefTo(trackedOf(oldBase, 'blk'), 'edge', edge.index)!], radius: { expr: '1 mm' },
    };
    const hole: HoleFeature = {
      id: 'hole', name: 'Hole 1', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'shp', points: ['hp'],
      diameter: { expr: '4 mm' }, depth: { kind: 'through' },
    };
    const oldFile: ModelDocument = {
      ...joinDoc(),
      features: [
        ...joinDoc().features,
        circleSketch('skb', blockFace, 5, 0, 2),
        circleSketch('skt', toolFace, 30, 0, 2),
        pointSketch('shp', blockFace, [{ id: 'hp', x: '-10 mm', y: '0 mm' }]),
        fillet,
        hole,
      ],
    };
    const old = await newRegen(true).regenerate(oldFile, { generation: 1 });
    for (const id of ['cmb', 'skb', 'skt', 'shp', 'fil', 'hole']) expect(old.current.features.get(id), id).toEqual({ state: 'ok' });
    const oldVolume = volumeOf(kernel, old.current.bodies.get('blk')!.token);

    // The same saved file opened by this version, where the join merges the faces.
    const opened = await newRegen().regenerate(oldFile, { generation: 2 });
    for (const id of ['cmb', 'skb', 'skt', 'shp', 'fil', 'hole']) expect(opened.current.features.get(id), id).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, opened.current.bodies.get('blk')!.token)).toBeCloseTo(oldVolume, 6);
    // The hole (4 mm through a 10 mm block, pi * 2^2 * 10 = 125.7 mm3) and the fillet's small cut are both in the volume.
    const cut = 12000 - volumeOf(kernel, opened.current.bodies.get('blk')!.token);
    expect(cut).toBeGreaterThan(125.6);
    expect(cut).toBeLessThan(140);
  });
});

describe('a cut that ends level with a face beside it', () => {
  /** The block (10 mm high) with a tower of 20 mm on x 5..20, and a cut that takes the tower down to the top of the block again. */
  const levelDoc = (extra: Feature[] = []): ModelDocument => {
    const base = centredBlock(40, 20);
    const [towerSketch, tower] = bodyFrom('tower', '5 mm', '-10 mm', '15 mm', '20 mm', '20 mm') as [Feature, ExtrudeFeature];
    const [toolSketch, tool] = bodyFrom('tool', '5 mm', '-10 mm', '15 mm', '20 mm', '10 mm') as [Feature, ExtrudeFeature];
    const high: Feature = { id: 'high', name: 'High', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: XY, distance: { expr: '10 mm' } } };
    return { ...base, features: [...base.features, towerSketch, { ...tower, operation: 'join', target: 'blk' }, high, { ...toolSketch, plane: { kind: 'referencePlane', featureId: 'high' } } as unknown as Feature, { ...tool, operation: 'cut', target: 'blk' }, ...extra] };
  };

  it('leaves one flat face, and a file that has a sketch on each of the two faces of before still opens with both', async () => {
    const old = await newRegen(false, true).regenerate(levelDoc(), { generation: 0 });
    expect(Object.fromEntries([...old.current.features].filter(([, x]) => x.state !== 'ok'))).toEqual({});
    const tops = topFacesOf(old, 'blk');
    expect(tops).toHaveLength(2);
    const on = (id: string, x: number): Feature => circleSketch(id, { kind: 'face', target: 'blk', face: topoRefTo(trackedOf(old, 'blk'), 'face', topFaceAt(trackedOf(old, 'blk').items, x)!.index)! }, x, 0, 2);
    const now = await newRegen().regenerate(levelDoc([on('sk1', -10), on('sk2', 12)]), { generation: 1 });
    for (const id of ['tool', 'sk1', 'sk2']) expect(now.current.features.get(id), id).toEqual({ state: 'ok' });
    expect(topFacesOf(now, 'blk')).toHaveLength(1);
    expect(topFacesOf(now, 'blk')[0]!.fingerprint.area).toBeCloseTo(800, 6);
    expect(trackedOf(now, 'blk').items.filter((i) => i.kind === 'face')).toHaveLength(6);
    expect(volumeOf(kernel, now.current.bodies.get('blk')!.token)).toBeCloseTo(8000, 6);
  });
});

/** The top face of the sample block that the join merges: plane z = 10, the top faces of the block and its copies. */
function topFacesOf(run: Awaited<ReturnType<Regenerator['regenerate']>>, id: string) {
  return trackedOf(run, id).items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && Math.abs(i.fingerprint.centroid[2] - 10) < 1e-6);
}

describe('the other joins merge the faces of one plane too (Extrude, Pattern, Mirror)', () => {
  it('an Extrude joined to the block, touching it, gives one top face of 800 + 400 = 1200 mm2 and 6 faces', async () => {
    const tool = bodyFrom('tool', '20 mm', '-10 mm', '20 mm', '20 mm', '10 mm')[1] as ExtrudeFeature;
    const joined: ExtrudeFeature = { ...tool, operation: 'join', target: 'blk' };
    const base = centredBlock(40, 20);
    const doc: ModelDocument = { ...base, features: [...base.features, rectangleFrom('stool', XY, '20 mm', '-10 mm', '20 mm', '20 mm'), joined] };
    const run = await newRegen().regenerate(doc, { generation: 0 });
    expect(run.current.features.get('tool')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(12000, 6);
    expect(trackedOf(run, 'blk').items.filter((i) => i.kind === 'face')).toHaveLength(6);
    const tops = topFacesOf(run, 'blk');
    expect(tops).toHaveLength(1);
    expect(tops[0]!.fingerprint.area).toBeCloseTo(1200, 6);
  });

  it('a linear Pattern of that Extrude join, copies touching, gives one top face of 2000 mm2 and 6 faces', async () => {
    const tool = bodyFrom('tool', '20 mm', '-10 mm', '20 mm', '20 mm', '10 mm')[1] as ExtrudeFeature;
    const joined: ExtrudeFeature = { ...tool, operation: 'join', target: 'blk' };
    const pattern: PatternFeature = {
      id: 'pat', name: 'Pattern 1', kind: 'pattern', suppressed: false, seedFeatureIds: ['tool'], target: 'blk',
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '3' }, spacing: { expr: '20 mm' } },
    };
    const base = centredBlock(40, 20);
    const doc: ModelDocument = { ...base, features: [...base.features, rectangleFrom('stool', XY, '20 mm', '-10 mm', '20 mm', '20 mm'), joined, pattern] };
    const run = await newRegen().regenerate(doc, { generation: 0 });
    expect(run.current.features.get('pat')).toEqual({ state: 'ok' });
    // Block 40 mm, then the Extrude and two copies of 20 mm each, end to end: x -20..80, 100 x 20 x 10 mm.
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(20000, 6);
    expect(trackedOf(run, 'blk').items.filter((i) => i.kind === 'face')).toHaveLength(6);
    const tops = topFacesOf(run, 'blk');
    expect(tops).toHaveLength(1);
    expect(tops[0]!.fingerprint.area).toBeCloseTo(2000, 6);
  });

  it('a Mirror joined about the right face of the block, copy touching, gives one top face of 1600 mm2 and volume 16000', async () => {
    const base = centredBlock(40, 20);
    const first = await newRegen().regenerate(base, { generation: 0 });
    const faces = trackedOf(first, 'blk').items;
    const right = faces.find((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && Math.abs(i.fingerprint.centroid[0] - 20) < 1e-6 && Math.abs(Math.abs(i.fingerprint.axis?.[0] ?? 0) - 1) < 1e-6);
    if (!right) throw new Error('no right face');
    const offer = sketchOnFace({ bodyId: 'blk', tracked: trackedOf(first, 'blk') }, right.index) as FaceSketchOffer;
    if (!offer.ok) throw new Error(`no plane on the right face: ${offer.reason}`);
    const mirror: PatternFeature = {
      id: 'mir', name: 'Mirror 1', kind: 'pattern', suppressed: false, seedFeatureIds: [], target: 'blk',
      spec: { type: 'mirror', plane: offer.plane, join: true },
    };
    const run = await newRegen().regenerate({ ...base, features: [...base.features, mirror] }, { generation: 0 });
    expect(run.current.features.get('mir')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, run.current.bodies.get('blk')!.token)).toBeCloseTo(16000, 6);
    expect(trackedOf(run, 'blk').items.filter((i) => i.kind === 'face')).toHaveLength(6);
    const tops = topFacesOf(run, 'blk');
    expect(tops).toHaveLength(1);
    expect(tops[0]!.fingerprint.area).toBeCloseTo(1600, 6);
  });
});

