// Linear pattern (P3-04e). Each expectation is worked out by hand in its comment and then checked with the real solver:
// the copies are solved from the sketch alone, so a copy that the relations did not tie would show as a free way to move.
import { describe, expect, it } from 'vitest';
import { createSolver } from '@cad/solver';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type Id, type SketchBatch, type SketchConstraint, type SketchEntity } from '../model/types';
import { planLinearPattern, type PatternDirection } from './pattern';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });

/** One hole at the origin (centre pa, radius 4), its centre fixed and its radius sized 4 mm. */
function hole(): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  return {
    entities: [P('pa', 0, 0), { id: 'h0', kind: 'circle', center: 'pa', radius: 4 }],
    constraints: [
      { id: 'kfix', enabled: true, constraint: { kind: 'fixed', point: { entity: 'pa', point: 'self' } } },
      { id: 'kr', enabled: true, constraint: { kind: 'radius', entity: 'h0', value: { expr: '4 mm' } } },
    ],
  };
}

function pattern(direction: PatternDirection, count: [number, number], distance: [number, number], base = hole(), picks = ['h0']) {
  const entities = base.entities;
  const res = planLinearPattern({ sketch: resolveSketch(entities), entities, picks, direction, count, distance, ids: createIdSource(100) });
  if ('error' in res) throw new Error(res.error);
  return { batch: res.batch, base, picks, res };
}

/** The sketch with the batch added, and the constraint kinds renamed to the solver's form (the same shapes). */
function sketchOf(base: { entities: SketchEntity[]; constraints: SketchConstraint[] }, batch: SketchBatch) {
  return { entities: [...base.entities, ...batch.entities], constraints: [...base.constraints, ...batch.constraints] };
}

/** The sketch with the first size that matches set to a new expression. */
function withExpr(sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }, match: (k: SketchConstraint) => boolean, expr: string) {
  let done = false;
  const constraints = sketch.constraints.map((k) => {
    if (done || !match(k)) return k;
    done = true;
    return { ...k, constraint: { ...k.constraint, value: { expr } } } as SketchConstraint;
  });
  return { entities: sketch.entities, constraints };
}

/** Solves, and returns the centres of every circle (by circle id) and the solver's count of ways to move. */
async function solve(sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }) {
  const solver = await createSolver();
  // The solver takes evaluated sizes (plain millimetres); the app evaluates the expressions before it solves.
  const numeric = sketch.constraints.map((c) => {
    const k = c.constraint as { value?: { expr: string } };
    return k.value ? { ...c, constraint: { ...k, value: parseFloat(k.value.expr) } } : c;
  });
  const res = await solver.solve({ entities: sketch.entities, constraints: numeric } as never);
  const centres = new Map<Id, { x: number; y: number; r: number }>();
  for (const e of sketch.entities) {
    if (e.kind !== 'circle') continue;
    const at = res.points[e.center];
    if (at) centres.set(e.id, { x: at.x, y: at.y, r: e.radius });
  }
  return { res, centres };
}

describe('linear pattern: planning', () => {
  it('a row of 5 holes: four copies, one circle each, and their helper lines and relations', () => {
    const { batch } = pattern({ kind: 'horizontal' }, [5, 1], [10, 0]);
    expect(batch.entities.filter((e) => e.kind === 'circle')).toHaveLength(4);
    // Equal radius for each of the 4 copies, and equal length for each helper after the master (3 of them): 4 + 3 = 7.
    expect(batch.constraints.filter((k) => k.constraint.kind === 'equal')).toHaveLength(7);
  });
});

describe('linear pattern: solved', () => {
  it('a row of 5 holes at 10 mm: centres at 10, 20, 30, 40 mm, all radius 4, fully constrained (0 ways to move)', async () => {
    const base = hole();
    const { batch } = pattern({ kind: 'horizontal' }, [5, 1], [10, 0], base);
    const { res, centres } = await solve(sketchOf(base, batch));
    expect(res.solved).toBe(true);
    expect(res.dof).toBe(0);
    expect(res.redundant).toEqual([]);
    expect(res.partlyRedundant).toEqual([]);
    expect(res.consistent).toBe(true);
    const xs = [...centres.values()].map((c) => c.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(0, 4);
    expect(xs.slice(1)).toEqual([10, 20, 30, 40].map((v) => expect.closeTo(v, 4)));
    for (const c of centres.values()) expect(c.y).toBeCloseTo(0, 4);
  });

  it('the spacing is one size: the master at 12 mm moves every copy to 12, 24, 36, 48 mm', async () => {
    const base = hole();
    const { batch } = pattern({ kind: 'horizontal' }, [5, 1], [10, 0], base);
    const edited = withExpr(sketchOf(base, batch), (k) => k.constraint.kind === 'distance', '12 mm');
    const { res, centres } = await solve(edited);
    expect(res.redundant).toEqual([]);
    const xs = [...centres.values()].map((c) => c.x).sort((a, b) => a - b);
    expect(xs.slice(1)).toEqual([12, 24, 36, 48].map((v) => expect.closeTo(v, 4)));
  });

  it('given the sketch relations, the original is fixed by one relation (not twice when it is fixed already): a spacing edit moves the copies, not the original', async () => {
    // The hole without its fix: the planner adds one fixed relation for the original's centre.
    const base = hole();
    const unfixed = { entities: base.entities, constraints: base.constraints.filter((k) => k.id !== 'kfix') };
    const entities = unfixed.entities;
    const res = planLinearPattern({ sketch: resolveSketch(entities), entities, picks: ['h0'], direction: { kind: 'horizontal' }, count: [5, 1], distance: [10, 0], ids: createIdSource(100), constraints: unfixed.constraints });
    if ('error' in res) throw new Error(res.error);
    expect(res.batch.constraints.filter((k) => k.constraint.kind === 'fixed')).toHaveLength(1);
    const edited = withExpr(sketchOf(unfixed, res.batch), (k) => k.constraint.kind === 'distance', '12 mm');
    const { res: solved, centres } = await solve(edited);
    expect(solved.solved).toBe(true);
    expect(solved.redundant).toEqual([]);
    expect(solved.dof).toBe(0);
    const xs = [...centres.values()].map((c) => c.x).sort((a, b) => a - b);
    expect(xs).toEqual([0, 12, 24, 36, 48].map((v) => expect.closeTo(v, 4)));

    // Given the fix already, the planner adds none.
    const again = planLinearPattern({ sketch: resolveSketch(base.entities), entities: base.entities, picks: ['h0'], direction: { kind: 'horizontal' }, count: [5, 1], distance: [10, 0], ids: createIdSource(100), constraints: base.constraints });
    if ('error' in again) throw new Error(again.error);
    expect(again.batch.constraints.filter((k) => k.constraint.kind === 'fixed')).toHaveLength(0);
  });

  it('the original hole sized 5 mm: every copy follows to radius 5', async () => {
    const base = hole();
    const { batch } = pattern({ kind: 'horizontal' }, [5, 1], [10, 0], base);
    const edited = withExpr(sketchOf(base, batch), (k) => k.id === 'kr', '5 mm');
    const { res } = await solve(edited);
    expect(res.solved).toBe(true);
    expect(res.redundant).toEqual([]);
    // Original and all four copies solve to radius 5 (the solver's radii, not the stored ones).
    const radii = Object.entries(res.radii).filter(([id]) => /^(h0|c\d+)$/.test(id)).map(([, r]) => r);
    expect(radii).toHaveLength(5);
    for (const r of radii) expect(r).toBeCloseTo(5, 4);
  });

  it('a grid of 3 by 2 at 10 mm and 6 mm: centres at i x 10 and j x 6, fully constrained', async () => {
    const base = hole();
    const { batch } = pattern({ kind: 'horizontal' }, [3, 2], [10, 6], base);
    const { res, centres } = await solve(sketchOf(base, batch));
    expect(res.solved).toBe(true);
    expect(res.dof).toBe(0);
    expect(res.redundant).toEqual([]);
    expect(res.partlyRedundant).toEqual([]);
    const got = [...centres.values()].map((c) => [Math.round(c.x * 1000) / 1000, Math.round(c.y * 1000) / 1000]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    const want = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) want.push([i * 10, j * 6]);
    want.sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    expect(got).toEqual(want);
  });
});

describe('linear pattern: direction by a line', () => {
  it('a line at 30 degrees: a row of 4 at 10 mm copies along it: centres at 10 x (cos 30, sin 30) steps, fully constrained', async () => {
    const base = hole();
    // The direction line: from (0,0) to 10 mm at 30 degrees, both ends fixed (the line is only a direction here).
    const c = Math.cos(Math.PI / 6) * 10;
    const s = Math.sin(Math.PI / 6) * 10;
    base.entities.push(P('q0', 0, 0), P('q1', c, s), { id: 'dl', kind: 'line', start: 'q0', end: 'q1' });
    base.constraints.push(
      { id: 'kq0', enabled: true, constraint: { kind: 'fixed', point: { entity: 'q0', point: 'self' } } },
      { id: 'kq1', enabled: true, constraint: { kind: 'fixed', point: { entity: 'q1', point: 'self' } } },
    );
    const { batch } = pattern({ kind: 'line', line: 'dl' }, [4, 1], [10, 0], base);
    const { res, centres } = await solve(sketchOf(base, batch));
    expect(res.solved).toBe(true);
    expect(res.dof).toBe(0);
    expect(res.redundant).toEqual([]);
    expect(res.partlyRedundant).toEqual([]);
    const xs = [...centres.values()].map((v) => v.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(0, 4);
    [1, 2, 3].forEach((k, i) => {
      expect(xs[i + 1]).toBeCloseTo(k * 10 * Math.cos(Math.PI / 6), 3);
    });
  });
});

