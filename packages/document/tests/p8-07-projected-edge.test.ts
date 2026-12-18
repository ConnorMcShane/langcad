// P8-07 document: a copied edge (projectedEdge) on the real kernel. The edge is named by its TopoRef, read from the body on every
// build and projected onto the sketch. Hand values: a 40 x 20 x 10 mm block centred on the origin has its bottom edges at z = 0,
// so the four bottom edges, copied into the XY sketch, make one rectangle of area 40 x 20 = 800 mm2 that extrudes 5 mm to 4000 mm3.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { topoRefTo, type TrackedShape } from '../src/provenance/provenance';
import { Regenerator } from '../src/regen';
import type { ExtraSketchEntity, ExtrudeFeature, Feature, ModelDocument, SketchFeature, TopoRef } from '../src/schema/types';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { FakeSolver } from '../src/testing/fake-solver';
import { centredBlock, circleSketch } from './support/mechanical-docs';
import { sampleDocument } from '../src/testing/fixtures';
import { RealKernel, volumeOf } from './support/real-kernel';

const STAMP = '2026-12-18T00:00:00.000Z';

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

/** A straight edge of a body: its reference and its two end points in model space, from the measured line. */
interface LineEdge {
  readonly ref: TopoRef;
  readonly a: [number, number, number];
  readonly b: [number, number, number];
}

/** The straight edges of a body whose measured geometry satisfies `keep`, each with its end points. */
type V3t = readonly [number, number, number];
function lineEdges(tracked: TrackedShape, keep: (centroid: V3t, axis: V3t) => boolean): LineEdge[] {
  const out: LineEdge[] = [];
  for (const item of tracked.items) {
    const fp = item.fingerprint;
    const axis = fp.axis;
    const length = fp.length;
    if (item.kind !== 'edge' || fp.geom !== 'line' || !axis || length === undefined) continue;
    if (!keep(fp.centroid, axis)) continue;
    const ref = topoRefTo(tracked, 'edge', item.index)!;
    const h = length / 2;
    const [cx, cy, cz] = fp.centroid;
    const [dx, dy, dz] = axis;
    out.push({ ref, a: [cx - h * dx, cy - h * dy, cz - h * dz], b: [cx + h * dx, cy + h * dy, cz + h * dz] });
  }
  return out;
}

const bottomEdges = (tracked: TrackedShape): LineEdge[] => lineEdges(tracked, (c, axis) => Math.abs(c[2]) < 1e-6 && Math.abs(axis[2]) < 1e-9);

/** A sketch on the XY plane: its origin point, the given points, and the extra entities (copied edges). */
function copySketch(extra: ExtraSketchEntity[], points: Array<{ id: string; x: number; y: number }> = []): SketchFeature {
  return {
    id: 'ps',
    name: 'Copy sketch',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: [{ id: 'so', kind: 'point', x: 0, y: 0 }, ...points.map((p) => ({ id: p.id, kind: 'point' as const, x: p.x, y: p.y }))],
    constraints: [],
    extraEntities: extra,
  };
}

const CORNERS = [
  { id: 'c0', x: 1, y: 1 },
  { id: 'c1', x: 2, y: 2 },
  { id: 'c2', x: 3, y: 3 },
  { id: 'c3', x: 4, y: 4 },
];

/** The copied edge of a body edge, with each end point named by the corner it lands on (within 1e-6 mm). */
function copyOf(id: string, edge: LineEdge): ExtraSketchEntity {
  const corner = (p: readonly number[]): string => {
    const c = [
      ['c0', -20, -10],
      ['c1', 20, -10],
      ['c2', 20, 10],
      ['c3', -20, 10],
    ].find(([, x, y]) => Math.hypot(p[0]! - (x as number), p[1]! - (y as number)) < 1e-6);
    if (!c) throw new Error(`no corner at ${p[0]}, ${p[1]}`);
    return c[0] as string;
  };
  return { id, kind: 'projectedEdge', source: edge.ref, start: corner(edge.a), end: corner(edge.b) };
}

function extrudeOf(id: string, sketchId: string, outer: string[], distance: string): ExtrudeFeature {
  return {
    id,
    name: `Extrude ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer, holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: distance } },
    operation: 'newBody',
  };
}

function withSketch(base: ModelDocument, sketch: SketchFeature, extra: Feature[] = []): ModelDocument {
  return { ...base, features: [...base.features, sketch, ...extra] };
}

/** The block and the four bottom edges copied into the sketch, from a first regeneration of the block. */
async function copiedBottom(): Promise<{ block: ModelDocument; edges: LineEdge[] }> {
  const block = centredBlock(40, 20);
  const first = await newRegen().regenerate(block, { generation: 1 });
  expect(first.current.status).toBe('ok');
  const edges = bottomEdges(first.current.bodies.get('blk')!.tracked);
  return { block, edges };
}

describe('a copied edge is read from its body and projected onto the sketch', () => {
  it('the four bottom edges of a 40 x 20 block make one 800 mm2 region that extrudes to 4000 mm3', async () => {
    const { block, edges } = await copiedBottom();
    expect(edges).toHaveLength(4);
    const copy = withSketch(block, copySketch(edges.map((e, i) => copyOf(`e${i}`, e)), CORNERS));
    const sketched = await newRegen().regenerate(copy, { generation: 1 });
    expect(sketched.current.features.get('ps')).toMatchObject({ state: 'ok' });
    const out = sketched.current.sketches.get('ps')!;
    const corners: Record<string, [number, number]> = { c0: [-20, -10], c1: [20, -10], c2: [20, 10], c3: [-20, 10] };
    for (const [id, [x, y]] of Object.entries(corners)) {
      expect(out.points[id]!.x).toBeCloseTo(x, 9);
      expect(out.points[id]!.y).toBeCloseTo(y, 9);
    }
    expect(out.regions).toHaveLength(1);
    expect(out.regions[0]!.area).toBeCloseTo(800, 6);
    expect(out.issues).toEqual([]);

    const outer = out.regions[0]!.outer.entities;
    const extruded = withSketch(block, copySketch(edges.map((e, i) => copyOf(`e${i}`, e)), CORNERS), [extrudeOf('x2', 'ps', [...outer], '5 mm')]);
    const run = await newRegen().regenerate(extruded, { generation: 2 });
    expect(run.current.status).toBe('ok');
    expect(volumeOf(kernel, run.current.bodies.get('x2')!.token)).toBeCloseTo(4000, 3);
  });

  it('a copied edge follows its body: after the block is made 50 mm wide, the copied corners move with it', async () => {
    const { block, edges } = await copiedBottom();
    const regen = newRegen();
    await regen.regenerate(withSketch(block, copySketch(edges.map((e, i) => copyOf(`e${i}`, e)), CORNERS)), { generation: 1 });
    const wider = withSketch(centredBlock(50, 20), copySketch(edges.map((e, i) => copyOf(`e${i}`, e)), CORNERS));
    const run = await regen.regenerate(wider, { generation: 2 });
    expect(run.current.features.get('ps')).toMatchObject({ state: 'ok' });
    expect(run.current.sketches.get('ps')!.points['c1']!.x).toBeCloseTo(25, 9);
    expect(run.current.sketches.get('ps')!.points['c0']!.x).toBeCloseTo(-25, 9);
    expect(run.current.sketches.get('ps')!.regions[0]!.area).toBeCloseTo(1000, 6);
  });

  it('a copied edge that is gone fails the sketch plainly, and the last valid model stays on screen', async () => {
    const { block, edges } = await copiedBottom();
    const regen = newRegen();
    const good = await regen.regenerate(withSketch(block, copySketch(edges.map((e, i) => copyOf(`e${i}`, e)), CORNERS)), { generation: 1 });
    expect(good.current.status).toBe('ok');
    // Body 'blk' is now a cylinder: it is still there, but the edge the copy names is not in it.
    const base = sampleDocument({ fillet: false, chamfer: false });
    const cylinder: ModelDocument = {
      ...base,
      parameters: [],
      features: [circleSketch('cs', { kind: 'origin', plane: 'XY' }, 0, 0, 5), extrudeOf('blk', 'cs', ['csr'], '10 mm')],
    };
    const bad = await regen.regenerate(withSketch(cylinder, copySketch([{ id: 'e0', kind: 'projectedEdge', source: edges[0]!.ref, start: 'c0', end: 'c1' }], CORNERS)), { generation: 2 });
    expect(bad.current.features.get('ps')).toMatchObject({
      state: 'error',
      code: 'COPIED_EDGE_LOST',
      message: 'The copied edge in "Copy sketch" is not in the model any more. Copy the edge again.',
    });
    expect(bad.viewport?.generation).toBe(1);
  });

  it('a copied circle is refused: only straight edges can be copied yet', async () => {
    const base = sampleDocument({ fillet: false, chamfer: false });
    const cylinder: ModelDocument = {
      ...base,
      parameters: [],
      features: [circleSketch('cs', { kind: 'origin', plane: 'XY' }, 0, 0, 5), extrudeOf('cyl', 'cs', ['csr'], '10 mm')],
    };
    const run = await newRegen().regenerate(cylinder, { generation: 1 });
    expect(run.current.status).toBe('ok');
    const circle = run.current.bodies.get('cyl')!.tracked.items.find((i) => i.kind === 'edge' && i.fingerprint.geom === 'circle')!;
    const ref = topoRefTo(run.current.bodies.get('cyl')!.tracked, 'edge', circle.index)!;
    const doc = withSketch(cylinder, copySketch([{ id: 'e0', kind: 'projectedEdge', source: ref, start: 'c0', end: 'c1' }], CORNERS));
    const bad = await newRegen().regenerate(doc, { generation: 1 });
    expect(bad.current.features.get('ps')).toMatchObject({
      state: 'error',
      code: 'COPIED_EDGE_NOT_STRAIGHT',
      message: 'The copied edge in "Copy sketch" is not straight. Only straight edges can be copied yet.',
    });
  });

  it('a vertical edge runs across the sketch plane, so it is refused rather than made into a point', async () => {
    const { block } = await copiedBottom();
    const first = await newRegen().regenerate(block, { generation: 1 });
    const vertical = lineEdges(first.current.bodies.get('blk')!.tracked, (_c, axis) => Math.abs(axis[2]) > 0.999)[0]!;
    const bad = await newRegen().regenerate(withSketch(block, copySketch([copyOf('e0', vertical)], CORNERS)), { generation: 1 });
    expect(bad.current.features.get('ps')).toMatchObject({ state: 'error', code: 'COPIED_EDGE_ACROSS' });
  });

  it('an end point that is not a point of the sketch is refused by name', async () => {
    const { block, edges } = await copiedBottom();
    const bad = await newRegen().regenerate(withSketch(block, copySketch([{ id: 'e0', kind: 'projectedEdge', source: edges[0]!.ref, start: 'nope', end: 'c1' }], CORNERS)), { generation: 1 });
    expect(bad.current.features.get('ps')).toMatchObject({ state: 'error', code: 'COPIED_EDGE_POINTS' });
  });

  it('two copied edges that share an end point but put it in two places are refused', async () => {
    const { block, edges } = await copiedBottom();
    // The first edge ends at c1, and the second starts at c1 but runs from the other end of its own edge: c1 is in two places.
    const bad = await newRegen().regenerate(withSketch(block, copySketch([
      { id: 'e0', kind: 'projectedEdge', source: edges[0]!.ref, start: 'c0', end: 'c1' },
      { id: 'e1', kind: 'projectedEdge', source: edges[0]!.ref, start: 'c1', end: 'c0' },
    ], CORNERS)), { generation: 1 });
    expect(bad.current.features.get('ps')).toMatchObject({
      state: 'error',
      code: 'COPIED_EDGE_CLASH',
      message: 'The copied edges in "Copy sketch" share an end point, but they do not meet there. Copy them again.',
    });
  });

  it('a sketch with copied edges saves and loads to the same bytes, and regenerates to the same corners', async () => {
    const { block, edges } = await copiedBottom();
    const doc = withSketch(block, copySketch(edges.map((e, i) => copyOf(`e${i}`, e)), CORNERS));
    const text = serializeProject(doc, STAMP);
    const back = parseProject(text).document;
    expect(serializeProject(back, STAMP)).toBe(text);
    const run = await newRegen().regenerate(back, { generation: 1 });
    expect(run.current.sketches.get('ps')!.points['c1']!.x).toBeCloseTo(20, 9);
    expect(run.current.sketches.get('ps')!.regions[0]!.area).toBeCloseTo(800, 6);
  });
});

