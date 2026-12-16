// Holes against the real kernel (packages/kernel over occt-wasm, in Node).
//
// The base body is the sample block f2: 40 x 20 x 10 mm, its bottom on the XY plane (z = 0) and its top at z = 10.
// Holes are placed by sketch points. Top holes sit on a reference plane at z = 10, bottom holes on the XY plane.
// Every expected volume is calculated by hand in the test; the numbers in the comments are the working.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import { ISO_METRIC_HOLES, ISO_METRIC_HOLE_SOURCES, isoMetricHole } from '../src/data/iso-metric-holes';
import { addHole } from '../src/edit/mechanical';
import { EditError } from '../src/core/diagnostics';
import type { Feature, HoleFeature, ModelDocument, Parameter, PlaneRef, SketchEntity, SketchConstraint } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';

const PI = Math.PI;
const BOX_VOLUME = 40 * 20 * 10; // 8000 mm^3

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

function bodyOf(run: RegenResult, bodyId = 'f2') {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the current run`);
  return b;
}

function volumeIn(run: RegenResult, bodyId = 'f2'): number {
  return volumeOf(kernel, bodyOf(run, bodyId).token);
}

function faceCount(run: RegenResult, bodyId = 'f2'): number {
  return bodyOf(run, bodyId).tracked.items.filter((i) => i.kind === 'face').length;
}

const global = { kind: 'global' } as const;

function param(id: string, name: string, expr: string): Parameter {
  return { id, name, kind: 'length', expr, scope: global };
}

interface PointSpec {
  readonly id: string;
  /** Expressions for the distances from the sketch origin. */
  readonly x: string;
  readonly y: string;
}

/** A sketch whose point entities are fixed by distances from its origin point `so`. Fully constrained. */
function holeSketch(id: string, plane: PlaneRef, points: readonly PointSpec[]): Feature {
  const entities: SketchEntity[] = [{ id: 'so', kind: 'point', x: 0, y: 0 }];
  const constraints: SketchConstraint[] = [{ id: `${id}-fix`, enabled: true, constraint: { kind: 'fixed', point: { entity: 'so', point: 'self' } } }];
  for (const p of points) {
    entities.push({ id: p.id, kind: 'point', x: 5, y: 5 });
    constraints.push({
      id: `${id}-${p.id}-x`,
      enabled: true,
      constraint: { kind: 'horizontalDistance', a: { entity: 'so', point: 'self' }, b: { entity: p.id, point: 'self' }, value: { expr: p.x } },
    });
    constraints.push({
      id: `${id}-${p.id}-y`,
      enabled: true,
      constraint: { kind: 'verticalDistance', a: { entity: 'so', point: 'self' }, b: { entity: p.id, point: 'self' }, value: { expr: p.y } },
    });
  }
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities, constraints };
}

/** The sample block with holes on the top face (z = 10) or on the bottom face (z = 0). */
function holeDoc(
  points: readonly PointSpec[],
  hole: Partial<HoleFeature>,
  where: 'top' | 'bottom' = 'top',
  extraParams: readonly Parameter[] = [],
): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  const planeFeatures: Feature[] =
    where === 'top'
      ? [
          {
            id: 'rp',
            name: 'Top plane',
            kind: 'referencePlane',
            suppressed: false,
            spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '10 mm' } },
          },
        ]
      : [];
  const plane: PlaneRef = where === 'top' ? { kind: 'referencePlane', featureId: 'rp' } : { kind: 'origin', plane: 'XY' };
  const holeFeature: HoleFeature = {
    id: 'hole',
    name: 'Holes',
    kind: 'hole',
    suppressed: false,
    target: 'f2',
    sketchId: 'sh',
    points: points.map((p) => p.id),
    diameter: { expr: '6 mm' },
    depth: { kind: 'through' },
    ...hole,
  };
  return {
    ...base,
    parameters: [...base.parameters, ...extraParams],
    features: [...base.features, ...planeFeatures, holeSketch('sh', plane, points), holeFeature],
  };
}

/** Points on the top face, one hole at (x, y) from the sketch origin. */
const at = (id: string, x: string, y: string): PointSpec => ({ id, x, y });

describe('holes: volumes from hand calculation', () => {
  it('a through hole removes pi r^2 times the thickness: d = 6 mm gives 8000 - 90 pi', async () => {
    const run = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], {}), { generation: 1 });
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    // pi * 3^2 * 10 = 90 pi
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - 90 * PI, 3);
    // Six box faces, the top and bottom with a hole in them, and the hole wall.
    expect(faceCount(run.current)).toBe(7);
    expect(run.current.status).toBe('ok');
  });

  it('a blind hole with a 118 degree drill point: removed = pi r^2 * 6 + pi r^2 * tip / 3', async () => {
    const run = await newRegen().regenerate(
      holeDoc([at('h1', '20 mm', '10 mm')], { depth: { kind: 'blind', depth: { expr: '6 mm' }, drillPointAngle: { expr: '118 deg' } } }),
      { generation: 1 },
    );
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    // Drill point: tip = r / tan(118 deg / 2) = 3 / tan(59 deg) = 1.80028...
    const tip = 3 / Math.tan((59 * PI) / 180);
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - (PI * 9 * 6 + (PI * 9 * tip) / 3), 3);
    // Top, bottom, four sides, the hole wall and the drill-point cone.
    expect(faceCount(run.current)).toBe(8);
  });

  it('a blind hole with a flat bottom removes pi r^2 times its depth', async () => {
    const run = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], { depth: { kind: 'blind', depth: { expr: '4 mm' } } }), { generation: 1 });
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    // pi * 3^2 * 4 = 36 pi, and the floor is a new face: six box faces, the wall and the floor.
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - 36 * PI, 3);
    expect(faceCount(run.current)).toBe(8);
  });

  it('a counterbore: 10 mm wide and 4 mm deep, then a 6 mm through hole: removed = 25 pi * 4 + 9 pi * 6', async () => {
    const run = await newRegen().regenerate(
      holeDoc([at('h1', '20 mm', '10 mm')], { head: { kind: 'counterbore', diameter: { expr: '10 mm' }, depth: { expr: '4 mm' } } }),
      { generation: 1 },
    );
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    // 100 pi + 54 pi = 154 pi
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - 154 * PI, 3);
    // Six box faces, the counterbore wall and floor, and the through hole wall.
    expect(faceCount(run.current)).toBe(9);
  });

  it('a countersink: 12 mm across at 90 degrees, then a 6 mm through hole: removed = 63 pi (cone) + 63 pi (hole)', async () => {
    const run = await newRegen().regenerate(
      holeDoc([at('h1', '20 mm', '10 mm')], { head: { kind: 'countersink', diameter: { expr: '12 mm' }, angleDeg: { expr: '90 deg' } } }),
      { generation: 1 },
    );
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    // Cone: radius 6 at the face, radius 3 after 3 mm (90 degrees), frustum = pi * 3 / 3 * (36 + 18 + 9) = 63 pi.
    // Hole: pi * 3^2 * (10 - 3) = 63 pi.
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - 126 * PI, 3);
    // Six box faces, the cone and the hole wall.
    expect(faceCount(run.current)).toBe(8);
  });

  it('four holes from four sketch points: four cylinders of 4 mm through 10 mm', async () => {
    const pts = [at('h1', '8 mm', '5 mm'), at('h2', '32 mm', '5 mm'), at('h3', '8 mm', '15 mm'), at('h4', '32 mm', '15 mm')];
    const run = await newRegen().regenerate(holeDoc(pts, { diameter: { expr: '4 mm' } }), { generation: 1 });
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    // Four times pi * 2^2 * 10 = 160 pi.
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - 160 * PI, 3);
    expect(faceCount(run.current)).toBe(10);
  });

  it('a hole on the bottom face goes into the material, the other way from the top', async () => {
    const top = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], {}), { generation: 1 });
    const bottom = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], {}, 'bottom'), { generation: 1 });
    expect(bottom.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(volumeIn(bottom.current)).toBeCloseTo(volumeIn(top.current), 6);
    expect(volumeIn(bottom.current)).toBeCloseTo(BOX_VOLUME - 90 * PI, 3);
  });
});

describe('holes: parameters move and resize them', () => {
  it('changing the diameter parameter resizes every hole', async () => {
    const regen = newRegen();
    const doc = holeDoc([at('h1', '8 mm', '5 mm'), at('h2', '32 mm', '15 mm')], { diameter: { expr: 'hd' } }, 'top', [param('p_hd', 'hd', '4 mm')]);
    const small = await regen.regenerate(doc, { generation: 1 });
    expect(volumeIn(small.current)).toBeCloseTo(BOX_VOLUME - 2 * PI * 4 * 10, 3);
    const big = await regen.regenerate(setParamExpr(doc, 'hd', '6 mm'), { generation: 2 });
    expect(big.current.features.get('hole')).toEqual({ state: 'ok' });
    // Two holes of radius 3: 2 * pi * 9 * 10 = 180 pi.
    expect(volumeIn(big.current)).toBeCloseTo(BOX_VOLUME - 180 * PI, 3);
  });

  it('changing a distance moves the hole: its wall centre follows the point', async () => {
    const regen = newRegen();
    const doc = holeDoc([at('h1', 'hx', '10 mm')], {}, 'top', [param('p_hx', 'hx', '12 mm')]);
    const first = await regen.regenerate(doc, { generation: 1 });
    expect(first.current.features.get('hole')).toEqual({ state: 'ok' });
    const wallX = (run: RegenResult): number => {
      const walls = bodyOf(run).tracked.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder');
      expect(walls).toHaveLength(1);
      return walls[0]!.fingerprint.centroid[0];
    };
    expect(wallX(first.current)).toBeCloseTo(12, 3);
    const moved = await regen.regenerate(setParamExpr(doc, 'hx', '30 mm'), { generation: 2 });
    expect(moved.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(wallX(moved.current)).toBeCloseTo(30, 3);
    expect(volumeIn(moved.current)).toBeCloseTo(BOX_VOLUME - 90 * PI, 3);
  });
});

describe('holes: refusals in plain words', () => {
  it('a hole off the body is an error that says it does not touch the body, and the last good body stays', async () => {
    const regen = newRegen();
    const good = await regen.regenerate(holeDoc([at('h1', '20 mm', '10 mm')], {}), { generation: 1 });
    expect(good.current.status).toBe('ok');
    // The point is 60 mm along x, outside the 40 mm wide block.
    const off = await regen.regenerate(holeDoc([at('h1', '60 mm', '10 mm')], {}), { generation: 2 });
    const state = off.current.features.get('hole');
    expect(state).toMatchObject({ state: 'error', code: 'HOLE_MISSES_BODY' });
    expect(state && state.state === 'error' ? state.message : '').toContain('does not touch the body');
    expect(off.current.status).toBe('failed');
    // The viewport is the last good run: the block with its through hole at x = 20 mm.
    expect(off.viewport?.bodies.has('f2')).toBe(true);
    expect(volumeOf(kernel, off.viewport!.bodies.get('f2')!.token)).toBeCloseTo(BOX_VOLUME - 90 * PI, 3);
  });

  it('a hole on the far side of the plane is refused: the bottom face flipped points away from the material', async () => {
    const run = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], { flip: true }, 'bottom'), { generation: 1 });
    expect(run.current.features.get('hole')).toMatchObject({ state: 'error', code: 'HOLE_MISSES_BODY' });
  });

  it('a zero diameter is refused as a non-positive length', async () => {
    const run = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], { diameter: { expr: '0 mm' } }), { generation: 1 });
    expect(run.current.features.get('hole')).toMatchObject({ state: 'error', code: 'NON_POSITIVE' });
  });

  it('a zero blind depth is refused as a non-positive length', async () => {
    const run = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '10 mm')], { depth: { kind: 'blind', depth: { expr: '0 mm' } } }), { generation: 1 });
    expect(run.current.features.get('hole')).toMatchObject({ state: 'error', code: 'NON_POSITIVE' });
  });

  it('a counterbore no wider than the hole is refused, in words', async () => {
    const run = await newRegen().regenerate(
      holeDoc([at('h1', '20 mm', '10 mm')], { head: { kind: 'counterbore', diameter: { expr: '6 mm' }, depth: { expr: '4 mm' } } }),
      { generation: 1 },
    );
    const state = run.current.features.get('hole');
    expect(state).toMatchObject({ state: 'error', code: 'HOLE_HEAD_SIZE' });
    expect(state && state.state === 'error' ? state.message : '').toContain('wider than the hole');
  });

  it('a counterbore deeper than a blind hole is refused', async () => {
    const run = await newRegen().regenerate(
      holeDoc([at('h1', '20 mm', '10 mm')], {
        depth: { kind: 'blind', depth: { expr: '3 mm' } },
        head: { kind: 'counterbore', diameter: { expr: '10 mm' }, depth: { expr: '4 mm' } },
      }),
      { generation: 1 },
    );
    expect(run.current.features.get('hole')).toMatchObject({ state: 'error', code: 'HOLE_DEPTH' });
  });

  it('a hole whose point is not a point of its sketch is refused', async () => {
    const doc = holeDoc([at('h1', '20 mm', '10 mm')], { points: ['nope'] });
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('hole')).toMatchObject({ state: 'error', code: 'HOLE_POINT_MISSING' });
  });

  it('a hole tangent to the side face keeps the block valid and removes pi r^2 * 10', async () => {
    // The centre is 3 mm from the front face (y = 0) with radius 3: the cutter touches the face along a line.
    // The whole disc lies inside the block, so the removed volume is still pi r^2 * 10 = 90 pi. The kernel accepts it
    // (a result that fails validity is an error in the kernel, not a body).
    const run = await newRegen().regenerate(holeDoc([at('h1', '20 mm', '3 mm')], {}), { generation: 1 });
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(volumeIn(run.current)).toBeCloseTo(BOX_VOLUME - 90 * PI, 3);
  });
});

describe('holes: memory stays stable', () => {
  it('repeating the same hole edit leaves the live kernel handles unchanged after the first cycle', async () => {
    const regen = newRegen();
    const doc = holeDoc([at('h1', '8 mm', '5 mm'), at('h2', '32 mm', '15 mm')], { diameter: { expr: 'hd' } }, 'top', [param('p_hd', 'hd', '4 mm')]);
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      const d = i % 2 === 0 ? '6 mm' : '5 mm';
      const run = await regen.regenerate(setParamExpr(doc, 'hd', d), { generation: i + 1 });
      expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
      seen.push(kernel.session.stats().liveHandles);
    }
    // The first cycle may hold more: the cache and the viewport keep what they need. Later cycles must not grow.
    expect(seen.slice(2)).toEqual([seen[2], seen[2], seen[2], seen[2]]);
  });

  it('disposing the regenerator returns the live kernel handles to the level before it ran', async () => {
    const before = kernel.session.stats().liveHandles;
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(holeDoc([at('h1', '8 mm', '5 mm'), at('h2', '32 mm', '15 mm')], {}), { generation: 1 });
    expect(run.current.features.get('hole')).toEqual({ state: 'ok' });
    expect(kernel.session.stats().liveHandles).toBeGreaterThan(before);
    await regen.dispose();
    expect(kernel.session.stats().liveHandles).toBe(before);
  });
});

describe('holes: the ISO metric table and the editing command', () => {
  it('the table covers M2 to M12 and names its source', () => {
    expect(ISO_METRIC_HOLES.map((h) => h.designation)).toEqual(['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12']);
    expect(ISO_METRIC_HOLE_SOURCES.clearance).toContain('ISO 273');
    const m6 = isoMetricHole('M6');
    expect(m6).toEqual({ designation: 'M6', nominal: 6, pitch: 1, tapDrill: 5, clearance: { close: 6.4, normal: 6.6, loose: 7 } });
    expect(isoMetricHole('M7')).toBeUndefined();
    for (const h of ISO_METRIC_HOLES) {
      expect(h.clearance.close).toBeLessThan(h.clearance.normal);
      expect(h.clearance.normal).toBeLessThan(h.clearance.loose);
      expect(h.tapDrill).toBeLessThan(h.nominal);
    }
  });

  it('addHole refuses a point that is not a point of the sketch, and a sketch that does not exist', () => {
    const doc = holeDoc([at('h1', '20 mm', '10 mm')], {});
    const hole = doc.features.find((f) => f.id === 'hole') as HoleFeature;
    expect(() => addHole({ ...doc, features: doc.features.filter((f) => f.id !== 'hole') }, { ...hole, points: ['so-missing'] })).toThrow(EditError);
    expect(() => addHole({ ...doc, features: doc.features.filter((f) => f.id !== 'hole') }, { ...hole, sketchId: 'nope' })).toThrow(EditError);
    const again = addHole({ ...doc, features: doc.features.filter((f) => f.id !== 'hole') }, hole);
    expect(again.features.some((f) => f.id === 'hole')).toBe(true);
  });
});
