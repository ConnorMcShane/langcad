// A join merges the faces that lie in one plane (P5-02c), on the real kernel. Hand values: the block is 40 x 20 x 10 (x -20..20,
// y -10..10, z 0..10); the tool is 20 x 20 x 10 at x 20..40, touching it along x = 20. Joined: 8000 + 4000 = 12000 mm3, and
// the top face is 800 + 400 = 1200 mm2. Unjoined the outline shows: 10 faces. Joined and unified: 6 faces.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { topoRefTo } from '../src/provenance/provenance';
import type { BooleanFeature, FilletFeature, Feature, ModelDocument, PlaneRef } from '../src/schema/types';
import type { GeometryKernel, KernelOp } from '../src/contracts/kernel';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, circleSketch, rectangleFrom } from './support/mechanical-docs';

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
function kernelFor(oldJoins: boolean): GeometryKernel {
  return new Proxy(kernel, {
    get(target, p) {
      if (p === 'run') {
        return (op: KernelOp, inputs: Parameters<GeometryKernel['run']>[1], options: Parameters<GeometryKernel['run']>[2]) =>
          target.run(oldJoins && op.op === 'boolean' && op.kind === 'fuse' ? { ...op, unify: false } : op, inputs, options);
      }
      const v = Reflect.get(target, p);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as unknown as GeometryKernel;
}

function newRegen(oldJoins = false): Regenerator {
  const regen = new Regenerator({ kernel: kernelFor(oldJoins), solver: new FakeSolver() });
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
});
