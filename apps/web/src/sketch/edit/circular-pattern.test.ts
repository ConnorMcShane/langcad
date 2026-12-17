// Circular pattern (P3-04f). Each expectation is worked out by hand in its comment and then checked with the real solver:
// the copies are solved from the sketch alone, so a copy the relations did not tie would show as a free way to move, and a
// relation that repeats would show as redundant.
import { describe, expect, it } from 'vitest';
import { createSolver } from '@cad/solver';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type Id, type SketchBatch, type SketchConstraint, type SketchEntity } from '../model/types';
import { planCircularPattern } from './circular-pattern';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });

/**
 * The centre C at the origin and one hole (centre pa at (0, R), radius 3, its radius sized 3 mm). The user has placed both
 * points (fixed by the user's own relations); the pattern adds no fixed relation of its own. `free` leaves them unplaced.
 */
function ring(R = 25, free = false): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  const placed: SketchConstraint[] = free
    ? []
    : [
        { id: 'kc', enabled: true, constraint: { kind: 'fixed', point: { entity: 'C', point: 'self' } } },
        { id: 'kpa', enabled: true, constraint: { kind: 'fixed', point: { entity: 'pa', point: 'self' } } },
      ];
  return {
    entities: [P('C', 0, 0), P('pa', 0, R), { id: 'h0', kind: 'circle', center: 'pa', radius: 3 }],
    constraints: [...placed, { id: 'kr', enabled: true, constraint: { kind: 'radius', entity: 'h0', value: { expr: '3 mm' } } }],
  };
}

function plan(base: { entities: SketchEntity[]; constraints: SketchConstraint[] }, picks: string[], count: number, angle: number) {
  const res = planCircularPattern({
    sketch: resolveSketch(base.entities),
    entities: base.entities,

    picks,
    centre: 'C',
    count,
    angle,
    ids: createIdSource(100),
  });
  if ('error' in res) throw new Error(res.error);
  return res;
}

function sketchOf(base: { entities: SketchEntity[]; constraints: SketchConstraint[] }, batch: SketchBatch) {
  return { entities: [...base.entities, ...batch.entities], constraints: [...base.constraints, ...batch.constraints] };
}

/**
 * Solves, as the app does: sizes are evaluated first: a length is millimetres, an angle is degrees turned to radians, as the solver takes
 * it. Only the two shapes this file uses are read: "N mm" and "N deg".
 */
async function solve(sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }) {
  const solver = await createSolver();
  const numeric = sketch.constraints.map((c) => {
    const k = c.constraint as { value?: { expr: string }; kind: string };
    // The app maps a point on a curve to the solver's coincidence with a curve (apps/web/src/modelling/sketch-solver-mapping.ts).
    if (k.kind === 'pointOnCurve') {
      const p = k as unknown as { point: unknown; curve: string };
      return { ...c, constraint: { kind: 'coincident', a: p.point, curve: p.curve } };
    }
    if (!k.value) return c;
    const n = parseFloat(k.value.expr);
    const value = k.kind === 'angle' ? (n * Math.PI) / 180 : n;
    return { ...c, constraint: { ...k, value } };
  });
  return solver.solve({ entities: sketch.entities, constraints: numeric } as never);
}

/** The angle of a point about C, in degrees from 0 to 360. */
const deg = (x: number, y: number) => ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;

describe('circular pattern: planning', () => {
  it('six holes on a circle: five copies, one construction circle, six chords (a full circle is cyclic)', () => {
    const { batch } = plan(ring(), ['h0'], 6, 360);
    expect(batch.entities.filter((e) => e.kind === 'circle' && e.construction === true)).toHaveLength(1);
    expect(batch.entities.filter((e) => e.kind === 'line')).toHaveLength(6);
    // Equal chords: six chords, all equal to the first: five equalities. Equal radii: one per copy: five.
    expect(batch.constraints.filter((k) => k.constraint.kind === 'equal')).toHaveLength(10);
  });

  it('no angle relation for a full circle; one for a part of one', () => {
    expect(plan(ring(), ['h0'], 4, 360).batch.constraints.filter((k) => k.constraint.kind === 'angle')).toHaveLength(0);
    expect(plan(ring(), ['h0'], 4, 90).batch.constraints.filter((k) => k.constraint.kind === 'angle')).toHaveLength(1);
  });

  it('refuses in plain words: one copy, a full circle of two, no centre, a centre that is not a point, an angle out of range, nothing picked', () => {
    const base = ring();
    const err = (picks: string[], count: number, angle: number, centre = 'C') =>
      planCircularPattern({ sketch: resolveSketch(base.entities), entities: base.entities, picks, centre, count, angle, ids: createIdSource(1) });
    expect(err(['h0'], 1, 360)).toEqual({ error: 'A pattern needs at least two copies: raise the count. The count is a whole number.' });
    expect(err(['h0'], 2, 360)).toEqual({ error: 'A full circle needs at least three copies. For two, give an angle under 360 degrees.' });
    expect(err(['h0'], 4, 0)).toEqual({ error: 'The angle must be more than 0 and at most 360 degrees.' });
    expect(err(['h0'], 4, 400)).toEqual({ error: 'The angle must be more than 0 and at most 360 degrees.' });
    expect(err(['h0'], 4, 360, 'h0')).toEqual({ error: 'Click the centre point of the pattern. It must be a point.' });
    expect(err([], 4, 360)).toEqual({ error: 'Pick the holes or points to pattern first.' });
  });

  it('refuses a hole that sits on the centre, in words', () => {
    const base = { entities: [P('C', 0, 0), P('pa', 0, 0), { id: 'h0', kind: 'circle' as const, center: 'pa', radius: 3 }], constraints: [] };
    const res = planCircularPattern({ sketch: resolveSketch(base.entities), entities: base.entities, picks: ['h0'], centre: 'C', count: 4, angle: 360, ids: createIdSource(1) });
    expect(res).toEqual({ error: 'A hole cannot sit on the centre of the pattern. Move it off the centre first.' });
  });

  it('P3-04g: the plan adds no fixed relation, for the centre or the original, free or placed', () => {
    const free = plan(ring(25, true), ['h0'], 4, 360);
    const placed = plan(ring(), ['h0'], 4, 360);
    expect(free.batch.constraints.filter((k) => k.constraint.kind === 'fixed')).toEqual([]);
    expect(placed.batch.constraints.filter((k) => k.constraint.kind === 'fixed')).toEqual([]);
  });
});

describe('circular pattern: solved', () => {
  for (const n of [3, 4, 6, 12]) {
    it(`a full circle of ${n}: copies at 360/${n} degree steps about the centre, radius 3, 0 ways to move, nothing redundant`, async () => {
      const base = ring();
      const { batch } = plan(base, ['h0'], n, 360);
      const res = await solve(sketchOf(base, batch));
      expect(res.solved).toBe(true);
      expect(res.redundant).toEqual([]);
      expect(res.partlyRedundant).toEqual([]);
      expect(res.dof).toBe(0);
      const copies = batch.entities.filter((e) => e.kind === 'point').map((e) => e.id);
      const angles = ['pa', ...copies].map((id) => {
        const p = res.points[id]!;
        return deg(p.x, p.y);
      });
      const expected = Array.from({ length: n }, (_, k) => (360 / n) * k);
      // The original at 90 degrees (pa is at (0, 25)): the copies follow it round the circle.
      const rel = angles.map((a) => (a - angles[0]! + 360) % 360).sort((a, b) => a - b);
      rel.forEach((a, i) => expect(a).toBeCloseTo(expected[i]!, 3));
      for (const e of batch.entities.filter((x) => x.kind === 'circle' && x.construction !== true)) expect(res.radii[e.id]).toBeCloseTo(3, 4);
    });
  }

  for (const [label, base] of [
    ['a free centre and a free original', ring(25, true)],
    ['a centre placed by the user, the original free', { ...ring(25, true), constraints: ring(25, true).constraints.concat([{ id: 'kc', enabled: true, constraint: { kind: 'fixed', point: { entity: 'C', point: 'self' } } } as SketchConstraint]) }],
  ] as const) {
    it(`P3-04g, ${label}: the copies add no way to move (the count equals the sketch without them), nothing redundant`, async () => {
      const { batch } = plan(base, ['h0'], 6, 360);
      const without = await solve(base);
      const withCopies = await solve(sketchOf(base, batch));
      expect(withCopies.solved).toBe(true);
      expect(withCopies.redundant).toEqual([]);
      expect(withCopies.dof).toBe(without.dof);
      expect(withCopies.dof).toBeGreaterThan(0);
    });
  }

  it('a part of a circle: four copies across 90 degrees, one angle size, 0 ways to move, nothing redundant', async () => {
    const base = ring();
    const { batch } = plan(base, ['h0'], 4, 90);
    const res = await solve(sketchOf(base, batch));
    expect(res.solved).toBe(true);
    expect(res.redundant).toEqual([]);
    expect(res.dof).toBe(0);
    const pts = ['pa', ...batch.entities.filter((e) => e.kind === 'point').map((e) => e.id)].map((id) => deg(res.points[id]!.x, res.points[id]!.y));
    // Starting at 90 degrees (the hole), the copies run 30 degrees apart to 180 degrees.
    expect(pts.map((a) => Math.round(a * 1000) / 1000)).toEqual([90, 120, 150, 180]);
  });

  it('resizing the original: the copies follow to radius 4 and stay where they are on the circle', async () => {
    const base = ring();
    const { batch } = plan(base, ['h0'], 6, 360);
    const sized = { ...base, constraints: base.constraints.map((k) => (k.id === 'kr' ? { ...k, constraint: { kind: 'radius', entity: 'h0', value: { expr: '4 mm' } } } : k)) } as typeof base;
    const res = await solve(sketchOf(sized, batch));
    expect(res.solved).toBe(true);
    expect(res.dof).toBe(0);
    for (const e of batch.entities.filter((x) => x.kind === 'circle' && x.construction !== true)) expect(res.radii[e.id]).toBeCloseTo(4, 4);
    // The copies still lie on the circle of radius 25 about the centre.
    for (const e of batch.entities.filter((x) => x.kind === 'point')) {
      const p = res.points[e.id as Id]!;
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(25, 3);
    }
  });

  it('two holes on two circles about one centre: two rings, each solved, nothing redundant', async () => {
    const base = { entities: [...ring().entities, P('pb', 25, 0), { id: 'h1', kind: 'circle' as const, center: 'pb', radius: 3 }], constraints: [...ring().constraints, { id: 'kpb', enabled: true, constraint: { kind: 'fixed' as const, point: { entity: 'pb', point: 'self' } } } as SketchConstraint, { id: 'kr1', enabled: true, constraint: { kind: 'radius' as const, entity: 'h1', value: { expr: '3 mm' } } }] };
    const { batch } = plan(base, ['h0', 'h1'], 3, 360);
    const res = await solve(sketchOf(base, batch));
    expect(res.solved).toBe(true);
    expect(res.redundant).toEqual([]);
    expect(res.dof).toBe(0);
  });

  it('P3-04g: a circle picked with its own centre point is refused in words, both orders', () => {
    const base = ring(25, true);
    for (const picks of [['h0', 'pa'], ['pa', 'h0']]) {
      const res = planCircularPattern({ sketch: resolveSketch(base.entities), entities: base.entities, picks, centre: 'C', count: 6, angle: 360, ids: createIdSource(100) });
      expect(res).toEqual({ error: expect.stringContaining('sit on one place') });
    }
  });
});
