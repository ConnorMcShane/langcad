// P8-06: a Rotate may turn about a straight line drawn in a sketch (AxisRef kind `sketchLine`, ADR-015). The line's direction is
// its own (start to end) and a point on it is its start point, both read from the sketch's placement, so the line need not lie
// through the origin or on the body. Regenerated on the real kernel (occt-wasm, in Node). The base is the sample block f2:
// 40 x 20 x 10 mm, corner at the origin, volume 8000 mm^3. Every expected box is a hand calculation.
//
// Hand rule: a turn by +90 deg about +X through (y0, z0) maps a point with relative (dy, dz) to (-dz, dy). So for the block
// [0,40] x [0,20] x [0,10] and a line along X at (y0, z0), the new box is y in [y0 - (z0 - 0), ...] etc. Each case says it.
import { modelMeaning } from '../src/testing/same-model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import { addFeature } from '../src/edit/commands';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { kindProblems } from '../src/schema/kinds';
import type { AxisRef, Feature, ModelDocument, RotateFeature, SketchEntity } from '../src/schema/types';
import { RealKernel } from './support/real-kernel';

const STAMP = '2026-12-18T00:00:00.000Z';
const F2_VOLUME = 8000;

let kernel: RealKernel;
const regens: Regenerator[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

async function regenerate(doc: ModelDocument): Promise<RegenResult> {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return (await regen.regenerate(doc, { generation: 1 })).current;
}

/**
 * A sketch on the XZ origin plane. Its local x is model X and its local y is model Z (ORIGIN_FRAMES: XZ has y = +Z), so a line
 * from local (x1, z1) to (x2, z2) is the model line from (x1, 0, z1) to (x2, 0, z2). Its two points are fixed.
 */
function axisSketch(id: string, lineId: string, from: [number, number], to: [number, number]): Feature {
  const entities: SketchEntity[] = [
    { id: `${id}p1`, kind: 'point', x: from[0], y: from[1] },
    { id: `${id}p2`, kind: 'point', x: to[0], y: to[1] },
    { id: lineId, kind: 'line', start: `${id}p1`, end: `${id}p2` },
  ];
  return {
    id,
    name: `Sketch ${id}`,
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XZ' },
    entities,
    constraints: [
      { id: `${id}c1`, enabled: true, constraint: { kind: 'fixed', point: { entity: `${id}p1`, point: 'self' } } },
      { id: `${id}c2`, enabled: true, constraint: { kind: 'fixed', point: { entity: `${id}p2`, point: 'self' } } },
    ],
  } as Feature;
}

function sketchLine(sketchId: string, lineId: string): AxisRef {
  return { kind: 'sketchLine', sketchId, lineId };
}

function rotate(n: number, target: string, axis: AxisRef, angle: string, copy = false): RotateFeature {
  return { id: `p${n}`, name: `Rotate ${n}`, kind: 'rotate', suppressed: false, target, axis, angle: { expr: angle }, copy };
}

/** The sample part (f2 and f5) with a sketch and steps after it. The sketch must come before the step that uses it. */
function withSteps(...extra: Feature[]): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  return { ...base, features: [...base.features, ...extra] };
}

/** The top front edge of f2: the line along X at y = 0, z = 10, drawn from x = 0 to x = 40. */
const TOP_EDGE_SKETCH = axisSketch('ax', 'axl', [0, 10], [40, 10]);

function shapeOf(run: RegenResult, bodyId: string) {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in this run`);
  const p = kernel.session.properties(b.token);
  return { volume: p.volume, min: p.bbox.min, max: p.bbox.max, faces: p.faces, edges: p.edges, valid: p.valid };
}

/** Kernel box corners agree with the hand values to a few 1e-13 mm, so they are compared to 1e-6 mm. */
function near(actual: readonly number[], expected: readonly number[]): void {
  expect(actual.length).toBe(expected.length);
  expected.forEach((e, i) => expect(actual[i]).toBeCloseTo(e, 6));
}

describe('rotate about a line drawn in a sketch', () => {
  it('a box turned 90 deg about a sketch line on its top edge keeps its volume and moves as the hand calculation says', async () => {
    // The line runs along +X at y = 0, z = 10. +90 deg about it maps (dy, dz) to (-dz, dy) with dz = z - 10 in [-10, 0] and dy = y
    // in [0, 20]: y in [0, 10] and z in [10, 30]. The x extent stays 40.
    const run = await regenerate(withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, [0, 0, 10]);
    near(f2.max, [40, 10, 30]);
    expect(f2.faces).toBe(6);
    expect(f2.edges).toBe(12);
    expect(f2.valid).toBe(true);
  });

  it('a turn of -90 deg about the same line turns the other way: y in [-10, 0], z in [-10, 10]', async () => {
    const run = await regenerate(withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axl'), '-90 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, [0, -10, -10]);
    near(f2.max, [40, 0, 10]);
    expect(f2.valid).toBe(true);
  });

  it('the line keeps its own direction: drawn from x = 40 to x = 0, +90 deg turns the box the -90 deg way', async () => {
    const reversed = axisSketch('ax', 'axl', [40, 10], [0, 10]);
    const run = await regenerate(withSteps(reversed, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, [0, -10, -10]);
    near(f2.max, [40, 0, 10]);
  });

  it('a line above the box, not through the origin, turns the box about itself (it is not an origin axis)', async () => {
    // The line runs along X at y = 0, z = 30. +90 deg maps (dy, dz) to (-dz, dy) with dz = z - 30 in [-30, -20] and dy in [0, 20]:
    // y in [20, 30] and z in [30, 50].
    const above = axisSketch('ax', 'axl', [0, 30], [40, 30]);
    const run = await regenerate(withSteps(above, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, [0, 20, 30]);
    near(f2.max, [40, 30, 50]);
  });

  it('a turn about a sketch line with copy makes a new body and the original stays where it was', async () => {
    const run = await regenerate(withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg', true)));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    expect([...run.bodies.keys()].sort()).toEqual(['f2', 'f5', 'p2']);
    near(shapeOf(run, 'f2').min, [0, 0, 0]);
    near(shapeOf(run, 'f2').max, [40, 20, 10]);
    expect(shapeOf(run, 'p2').volume).toBeCloseTo(F2_VOLUME, 6);
  });

  it('a file with a sketch-line turn saves, loads and regenerates to the same geometry', async () => {
    const doc = withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg'));
    const text = serializeProject(doc, STAMP);
    const back = parseProject(text).document;
    expect(modelMeaning(back)).toEqual(modelMeaning(doc));
    expect(serializeProject(back, STAMP)).toBe(text);
    const first = await regenerate(doc);
    const reloaded = await regenerate(back);
    expect(reloaded.features.get('p2')).toEqual({ state: 'ok' });
    expect(shapeOf(reloaded, 'f2')).toEqual(shapeOf(first, 'f2'));
  });

  it('the stored form is ids only: the axis is the sketch id and the line id, with no index or kernel id', () => {
    const doc = withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg'));
    const back = parseProject(serializeProject(doc, STAMP)).document;
    const axis = (back.features.find((f) => f.id === 'p2') as RotateFeature).axis;
    expect(axis).toEqual({ kind: 'sketchLine', sketchId: 'ax', lineId: 'axl' });
    expect(Object.keys(axis).sort()).toEqual(['kind', 'lineId', 'sketchId']);
  });

  it('a line that is gone from the sketch is refused, and the message names the step', async () => {
    const run = await regenerate(withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'nope'), '90 deg')));
    expect(run.features.get('p2')).toMatchObject({ state: 'error', code: 'AXIS_LOST' });
    expect((run.features.get('p2') as { message: string }).message).toContain('Rotate "Rotate 2"');
  });

  it('a sketch that is not in the model is refused as a lost axis', async () => {
    const run = await regenerate(withSteps(rotate(2, 'f2', sketchLine('missing', 'axl'), '90 deg')));
    expect(run.features.get('p2')).toMatchObject({ state: 'error', code: 'AXIS_LOST' });
  });

  it('a point picked as the axis is refused: an axis must be a straight line', async () => {
    const run = await regenerate(withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axp1'), '90 deg')));
    expect(run.features.get('p2')).toMatchObject({ state: 'error', code: 'AXIS_INVALID' });
  });

  it('a line of zero length is refused', async () => {
    const zero = axisSketch('ax', 'axl', [5, 10], [5, 10]);
    const run = await regenerate(withSteps(zero, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg')));
    expect(run.features.get('p2')).toMatchObject({ state: 'error', code: 'AXIS_INVALID' });
  });

  it('the schema accepts a sketch-line axis, and names a missing sketch or line id', () => {
    const base = withSteps(TOP_EDGE_SKETCH, rotate(2, 'f2', sketchLine('ax', 'axl'), '90 deg'));
    const f = base.features.find((x) => x.id === 'p2')!;
    expect(kindProblems(f)).toEqual([]);
    expect(kindProblems({ ...f, axis: { kind: 'sketchLine', sketchId: 'ax', lineId: '' } } as Feature)).toEqual(['The rotation axis: its line is not named.']);
  });
});

describe('revolve about a sketch line, through the same resolver', () => {
  it('the sample rectangle, revolved 90 deg about its bottom edge line, is the Pappus solid: 800 mm^2 turned by 10 mm', async () => {
    // s1 is the 40 x 20 mm rectangle on XY; its line e1 runs along X at y = 0. Its centroid is 10 mm from the axis, so the solid
    // is 800 * 10 * (pi / 2) = 4000 pi mm^3.
    const doc = sampleDocument({ fillet: false, chamfer: false });
    const withRevolve: ModelDocument = addFeature(doc, {
      id: 'f8',
      name: 'Spin',
      kind: 'revolve',
      suppressed: false,
      profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
      axis: { kind: 'sketchLine', sketchId: 's1', lineId: 'e1' },
      angle: { expr: '90 deg' },
      operation: 'newBody',
    });
    const run = await regenerate(withRevolve);
    expect(run.features.get('f8')).toEqual({ state: 'ok' });
    expect(shapeOf(run, 'f8').volume).toBeCloseTo(4000 * Math.PI, 3);
    expect(shapeOf(run, 'f8').valid).toBe(true);
  });
});
