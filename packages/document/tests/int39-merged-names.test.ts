// INT-39: the names of merged faces survive any number of later operations, on the real kernel.
// Touching blocks of one height are joined by a Combine into b0. The references come from an older-style join (unify off:
// the faces stay apart), as an older file stores them. Sketches sit on the top of every block, and then operations are
// added one at a time: a join, a cut, a hole, a fillet, a shell, a pattern, a joined mirror and a second combine. After each
// step every feature must be ok and the volume must equal the older result's. Sizes are varied too.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import { topoRefTo } from '../src/provenance/provenance';
import type { BooleanFeature, ExtrudeFeature, FilletFeature, Feature, HoleFeature, ModelDocument, PatternFeature, PlaneRef, TopoRef } from '../src/schema/types';
import type { GeometryKernel, KernelOp } from '../src/contracts/kernel';
import { RealKernel, volumeOf } from './support/real-kernel';
import { circleSketch, pointSketch, rectangleFrom } from './support/mechanical-docs';

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };
/** The blocks start at this x, so no origin dimension is zero (the sketch refuses a zero size). */
const OFF = 5;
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

/** One regeneration's result, as the regenerator returns it. */
type Run = Awaited<ReturnType<Regenerator['regenerate']>>;

async function run(doc: ModelDocument, oldJoins: boolean): Promise<Run> {
  const regen = new Regenerator({ kernel: kernelFor(oldJoins), solver: new FakeSolver() });
  regens.push(regen);
  return regen.regenerate(doc, { generation: 1 });
}

/** The document with the given features (the sample's own features are replaced). */
function docWith(features: readonly Feature[]): ModelDocument {
  return { ...sampleDocument({ fillet: false, chamfer: false }), parameters: [], features };
}

/** Blocks b0..b(n-1): W long along x from x = i * W, 20 wide (y -10..10), H high; then the Combine that joins them into b0. */
function blockFeatures(n: number, W: number, H: number): Feature[] {
  const out: Feature[] = [];
  for (let i = 0; i < n; i++) {
    out.push(rectangleFrom(`s${i}`, XY, `${i * W + OFF} mm`, '-10 mm', `${W} mm`, '20 mm'));
    out.push({
      id: `b${i}`,
      name: `Block ${i}`,
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: `s${i}`, outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: `${H} mm` } },
      operation: 'newBody',
    });
  }
  const join: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op: 'union', target: 'b0', tools: Array.from({ length: n - 1 }, (_, i) => `b${i + 1}`) };
  return [...out, join];
}

type Tracked = NonNullable<ReturnType<Run['current']['bodies']['get']>>['tracked'];

/** The flat face with the given centroid and unit normal (the normal's sign matters), found by its position. */
function faceAt(tracked: Tracked, centroid: [number, number, number], normal: [number, number, number]): TopoRef {
  const f = tracked.items.find(
    (i) =>
      i.kind === 'face' &&
      i.fingerprint.geom === 'plane' &&
      centroid.every((c, k) => Math.abs(i.fingerprint.centroid[k]! - c) < 1e-6) &&
      normal.every((c, k) => Math.abs((i.fingerprint.axis?.[k] ?? 0) - c) < 1e-6),
  );
  if (!f) throw new Error(`no face at ${centroid.join(',')} normal ${normal.join(',')}`);
  return topoRefTo(tracked, 'face', f.index)!;
}

/** A line edge with the given centroid, found by its position. */
function edgeAt(tracked: Tracked, centroid: [number, number, number]): TopoRef {
  const e = tracked.items.find(
    (i) => i.kind === 'edge' && i.fingerprint.geom === 'line' && centroid.every((c, k) => Math.abs(i.fingerprint.centroid[k]! - c) < 1e-6),
  );
  if (!e) throw new Error(`no edge at ${centroid.join(',')}`);
  return topoRefTo(tracked, 'edge', e.index)!;
}

/** The references an older file would store, taken from the older-style join of the blocks. */
function referencesOf(n: number, W: number, H: number, tracked: Tracked) {
  return {
    top: Array.from({ length: n }, (_, k) => faceAt(tracked, [(k + 0.5) * W + OFF, 0, H], [0, 0, 1])),
    bottomOf0: faceAt(tracked, [W / 2 + OFF, 0, 0], [0, 0, -1]),
    leftOf0: faceAt(tracked, [OFF, 0, H / 2], [-1, 0, 0]),
    outerEdge0: edgeAt(tracked, [OFF, 0, H]),
    seamEdge: edgeAt(tracked, [(n - 0.5) * W + OFF, 10, H]),
  };
}

/** The steps after the join, in order. Each step is the features it adds. Positions are world coordinates on the faces. */
function steps(n: number, W: number, H: number, refs: ReturnType<typeof referencesOf>): Feature[][] {
  const onFace = (ref: TopoRef) => ({ kind: 'face' as const, target: 'b0', face: ref });
  const extrude = (id: string, sketchId: string, operation: 'join' | 'cut', distance: string): ExtrudeFeature => ({
    id,
    name: id,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer: [`${sketchId}r`], holes: [] }],
    // A cut goes into the body (from the top, downwards); a join goes out of it.
    direction: { kind: 'oneSide', flip: operation === 'cut' },
    extent: { kind: 'blind', distance: { expr: distance } },
    operation,
    target: 'b0',
  });
  const hole: HoleFeature = {
    id: 'hole', name: 'Hole 1', kind: 'hole', suppressed: false, target: 'b0', sketchId: 'shp', points: ['hp'], diameter: { expr: '4 mm' }, depth: { kind: 'through' },
  };
  const fillet: FilletFeature = { id: 'fil', name: 'Fillet 1', kind: 'fillet', suppressed: false, target: 'b0', edges: [refs.outerEdge0], radius: { expr: '1 mm' } };
  const pattern: PatternFeature = {
    id: 'pat', name: 'Pattern 1', kind: 'pattern', suppressed: false, seedFeatureIds: ['hole'], target: 'b0', spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '2' }, spacing: { expr: '4 mm' } },
  };
  // The mirror plane is the left face of block 0, so the mirrored copy touches the body and joins its faces.
  const mirror: PatternFeature = { id: 'mir', name: 'Mirror 1', kind: 'pattern', suppressed: false, seedFeatureIds: [], target: 'b0', spec: { type: 'mirror', plane: { kind: 'face', target: 'b0', face: refs.leftOf0 }, join: true } };
  const tool: Feature = rectangleFrom('sb3', XY, `${n * W + OFF} mm`, '-10 mm', `${W} mm`, '20 mm');
  const b3: ExtrudeFeature = { id: 'b3', name: 'Block 3', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'sb3', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: `${H} mm` } }, operation: 'newBody' };
  const combine2: BooleanFeature = { id: 'cmb2', name: 'Combine 2', kind: 'boolean', suppressed: false, op: 'union', target: 'b0', tools: ['b3'] };
  return [
    [circleSketch('sext', onFace(refs.top[0]!), W / 2 + OFF, 0, 3), extrude('ext', 'sext', 'join', '2 mm')],
    [circleSketch('scut', onFace(refs.top[n - 1]!), (n - 0.5) * W + OFF, 0, 2), extrude('cut', 'scut', 'cut', '1 mm')],
    [pointSketch('shp', onFace(refs.top[0]!), [{ id: 'hp', x: `${W / 2 + OFF} mm`, y: '-6 mm' }]), hole],
    [fillet],
    [pattern],
    [mirror],
    [tool, b3, combine2],
  ];
}

/**
 * Sketches on the top of every block, placed after a step: a feature is evaluated where it sits, so a sketch only sees the
 * operations before it. A name that stops resolving after the step shows as an error on its sketch.
 */
function topSketches(W: number, refs: ReturnType<typeof referencesOf>, tag: string): Feature[] {
  return refs.top.map((ref, k) => circleSketch(`st${k}${tag}`, { kind: 'face', target: 'b0', face: ref }, (k + 0.5) * W + OFF, 0, 1.5));
}

/** Every feature in the run is ok. Returns the ids that are not. */
function notOk(result: Run): string[] {
  return [...result.current.features.entries()]
    .filter(([, s]) => s.state !== 'ok')
    .map(([id, s]) => (s.state === 'error' ? `${id}=error[${s.code}] ${s.message}` : `${id}=${s.state}`));
}

describe('INT-39 a fillet on an edge the merge changes', () => {
  it('two blocks: the older fillet on the block 1 top-side edge (30 mm, merged into one 60 mm edge) is refused, by name, and not moved to the longer edge', async () => {
    const n = 2;
    const W = 30;
    const H = 10;
    const joinOnly = await run(docWith(blockFeatures(n, W, H)), true);
    const refs = referencesOf(n, W, H, joinOnly.current.bodies.get('b0')!.tracked);
    const fillet: FilletFeature = { id: 'fseam', name: 'Fillet seam', kind: 'fillet', suppressed: false, target: 'b0', edges: [refs.seamEdge], radius: { expr: '1 mm' } };
    const doc = [...blockFeatures(n, W, H), fillet];
    const older = await run(docWith(doc), true);
    const now = await run(docWith(doc), false);
    expect(older.current.features.get('fseam')).toEqual({ state: 'ok' });
    // The edge key is b1/cap:top&b1/lat:l2; the merge gives one edge of 60 mm there. The reference is not moved to it.
    expect(now.current.features.get('fseam')).toMatchObject({ state: 'referenceIssue', issues: [{ state: 'lost' }] });
  }, 300000);
});

describe('INT-39 a cut that splits a merged face', () => {
  it('two blocks cut apart by a slot across the seam: a sketch on a piece is refused in words, never moved to a piece; the volume is the older result', async () => {
    const n = 2;
    const W = 30;
    const H = 10;
    const joinOnly = await run(docWith(blockFeatures(n, W, H)), true);
    const refs = referencesOf(n, W, H, joinOnly.current.bodies.get('b0')!.tracked);
    // A slot 4 mm wide across the seam, cut through the full height: the merged top is cut into two faces.
    const slot: Feature[] = [
      rectangleFrom('sslot', XY, `${W + OFF - 2} mm`, '-10 mm', '4 mm', '20 mm'),
      { id: 'slot', name: 'Slot', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'sslot', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: `${H} mm` } }, operation: 'cut', target: 'b0' },
    ];
    const doc = [...blockFeatures(n, W, H), ...slot, ...topSketches(W, refs, '_after')];
    const older = await run(docWith(doc), true);
    const now = await run(docWith(doc), false);
    expect(notOk(older)).toEqual([]);
    expect(now.current.bodies.get('b0')).toBeDefined();
    expect(volumeOf(kernel, now.current.bodies.get('b0')!.token)).toBeCloseTo(volumeOf(kernel, older.current.bodies.get('b0')!.token), 6);
    for (const k of [0, 1]) {
      const st = now.current.features.get(`st${k}_after`);
      expect(st, `st${k}_after`).toMatchObject({ state: 'error', code: 'FACE_AMBIGUOUS' });
    }
  }, 300000);
});

describe('INT-39 names of merged faces survive later operations', () => {
  for (const [n, W, H] of [
    [2, 30, 10],
    [3, 30, 10],
    [2, 45, 14],
    [3, 45, 14],
  ] as const) {
    it(`${n} blocks, ${W} x 20 x ${H}: every name resolves after each operation, and the volume equals the older result's`, async () => {
      const joinOnly = await run(docWith(blockFeatures(n, W, H)), true);
      expect(joinOnly.current.features.get('cmb')).toEqual({ state: 'ok' });
      const refs = referencesOf(n, W, H, joinOnly.current.bodies.get('b0')!.tracked);
      const all = steps(n, W, H, refs);

      const failures: string[] = [];
      const doc: Feature[] = [...blockFeatures(n, W, H), ...topSketches(W, refs, '_join')];
      for (const [i, step] of all.entries()) {
        doc.push(...step, ...topSketches(W, refs, `_${i}`));
        const label = step.map((f) => f.id).join('+');
        const older = await run(docWith(doc), true);
        const now = await run(docWith(doc), false);
        const bad = notOk(now);
        if (notOk(older).length > 0) failures.push(`step ${i} (${label}): older result not ok: ${notOk(older).join(', ')}`);
        if (bad.length > 0) failures.push(`step ${i} (${label}): now not ok: ${bad.join(', ')}`);
        if (!now.current.bodies.has('b0') || !older.current.bodies.has('b0')) {
          failures.push(`step ${i}: body b0 missing`);
          continue;
        }
        const vOld = volumeOf(kernel, older.current.bodies.get('b0')!.token);
        const vNow = volumeOf(kernel, now.current.bodies.get('b0')!.token);
        if (Math.abs(vNow - vOld) > 1e-6 * Math.max(1, Math.abs(vOld))) failures.push(`step ${i} (${label}): volume ${vNow} != older ${vOld}`);
      }
      expect(failures).toEqual([]);
    }, 600000);
  }
});
